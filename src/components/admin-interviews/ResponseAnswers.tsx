"use client";
/**
 * The answers of one response (EBATT-730 Sprint 3, spec §3 step 2, amendment A6). One item per
 * ResponseAnswerRow, in the pinned set's order: the question, its operator-only tags, the
 * disposition, the respondent's words in a blockquote and the source. A model summary is shown only
 * after MODEL_SUMMARY_LABEL and never inside the blockquote (PRD §6 Claim ↔ Effect).
 */
import {
  ANSWER_SOURCE_LABELS, MODEL_SUMMARY_LABEL, type ResponseAnswerRow,
} from "@/lib/interviews/operator-api";
import type { InterviewAnswer } from "../../../generated/types";
import type { InterviewGuideId } from "@/lib/interviews/vocab";
import { toneTextClassName } from "@/components/ui/control-classes";

export interface ResponseAnswersProps {
  rows: readonly ResponseAnswerRow[];
  /** The response's guide: NS has no question set, so its rows read "Needs-survey question" (A6). */
  guideId: InterviewGuideId;
}

/** A stray row's question line: NS has no set (A6); another guide's stray answer is outside its set. */
function strayText(guideId: InterviewGuideId): string {
  return guideId === "NS" ? "Needs-survey question" : "Not in this response's question set.";
}

function AnswerBody({ answer }: { answer: InterviewAnswer | null }): React.ReactElement {
  if (answer === null) return <p className={toneTextClassName("muted")}>Not recorded.</p>;
  return (
    <div className="space-y-1">
      {answer.disposition === "answered" ? (
        <blockquote className="whitespace-pre-wrap border-l border-rim bg-surface pl-3">{answer.answerText ?? ""}</blockquote>
      ) : (
        <p>{answer.disposition === "declined" ? "Declined" : "Not applicable"}</p>
      )}
      <p className={`text-xs ${toneTextClassName("muted")}`}>{`Source: ${ANSWER_SOURCE_LABELS[answer.source]}`}</p>
      {answer.aiSummary === null ? null : (
        <p className="text-xs">
          <strong>{MODEL_SUMMARY_LABEL}</strong> {answer.aiSummary}
        </p>
      )}
    </div>
  );
}

function AnswerItem({ row, guideId }: { row: ResponseAnswerRow; guideId: InterviewGuideId }): React.ReactElement {
  return (
    <li className="space-y-1 border-b border-rim-hair pb-2">
      <p className="font-medium">{`${row.questionId}: ${row.text ?? strayText(guideId)}`}</p>
      {row.tags.length === 0 ? null : (
        <p className={`text-xs ${toneTextClassName("muted")}`}>{`Tags (operator only): ${row.tags.join(", ")}`}</p>
      )}
      <AnswerBody answer={row.answer} />
    </li>
  );
}

export default function ResponseAnswers({ rows, guideId }: ResponseAnswersProps): React.ReactElement {
  return (
    <section aria-labelledby="interview-console-answers" className="space-y-2">
      <h4 id="interview-console-answers" className="font-semibold">Answers</h4>
      {rows.length === 0 ? (
        <p className={`text-sm ${toneTextClassName("muted")}`}>No answers recorded.</p>
      ) : (
        <ol className="space-y-2 text-sm">
          {rows.map((row) => <AnswerItem key={row.questionId} row={row} guideId={guideId} />)}
        </ol>
      )}
    </section>
  );
}
