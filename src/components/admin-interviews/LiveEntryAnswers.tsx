"use client";
/**
 * The live-entry form's answer fieldset (EBATT-731 Sprint 3, spec §4.4, amendment A3). Controlled and
 * stateless: the parent (LiveEntryForm, Sprint 5) owns the drafts, and this component sends nothing.
 * Questions render in the order given, the bank's, so the closing question CC.01 comes last; the
 * question text renders as text, never HTML. Choosing declined or not applicable clears the answer and
 * disables its box; typing into the box of an unrecorded question records it as answered. All copy
 * is PROVISIONAL (A13).
 */
import {
  LIVE_ENTRY_ANSWER_MAX,
  LIVE_ENTRY_DISPOSITION_LABELS,
  type LiveEntryAnswerDraft,
  type LiveEntryQuestion,
} from "@/lib/interviews/operator-api";
import {
  INTERVIEW_ANSWER_DISPOSITIONS,
  type InterviewAnswerDisposition,
} from "@/lib/interviews/vocab";
import { fieldClassName, toneTextClassName } from "@/components/ui/control-classes";

export interface LiveEntryAnswersProps {
  questions: readonly LiveEntryQuestion[];
  value: Readonly<Record<string, LiveEntryAnswerDraft>>;
  onChange: (questionId: string, next: LiveEntryAnswerDraft) => void;
  disabled: boolean;
}

/** A question with no draft yet: not recorded, no text. */
const UNRECORDED: LiveEntryAnswerDraft = {
  disposition: null,
  text: "",
};

interface QuestionRowProps {
  question: LiveEntryQuestion;
  /** "{n} of {m}", the question's place in the set. */
  position: string;
  draft: LiveEntryAnswerDraft;
  onChange: (questionId: string, next: LiveEntryAnswerDraft) => void;
}

/** One question: its place and id, its text, a disposition select and an answer box. */
function QuestionRow({ question, position, draft, onChange }: QuestionRowProps): React.ReactElement {
  const closed = draft.disposition === "declined" || draft.disposition === "not_applicable";

  /** "Not recorded" (the empty value) is null and keeps the text; declined/not applicable clear it. */
  function chooseDisposition(raw: string): void {
    const disposition = raw === "" ? null : (raw as InterviewAnswerDisposition);
    const keepsText = disposition === "answered" || disposition === null;
    onChange(question.id, { disposition, text: keepsText ? draft.text : "" });
  }

  /** Typing into an unrecorded question's box records it as answered. */
  function typeAnswer(text: string): void {
    onChange(question.id, { disposition: draft.disposition ?? "answered", text });
  }

  return (
    <li className="space-y-2 rounded-sm border border-rim-hair bg-surface p-3">
      <p className={`text-xs ${toneTextClassName("muted")}`}>{`${position} · ${question.id}`}</p>
      <p className="text-sm">{question.text}</p>
      <select
        className={fieldClassName()}
        aria-label={`Disposition for ${question.id}`}
        value={draft.disposition ?? ""}
        onChange={(event) => chooseDisposition(event.target.value)}
      >
        <option value="">Not recorded</option>
        {INTERVIEW_ANSWER_DISPOSITIONS.map((disposition) => (
          <option key={disposition} value={disposition}>{LIVE_ENTRY_DISPOSITION_LABELS[disposition]}</option>
        ))}
      </select>
      <textarea
        className={fieldClassName()}
        aria-label={`Answer to ${question.id}`}
        value={draft.text}
        maxLength={LIVE_ENTRY_ANSWER_MAX}
        rows={3}
        disabled={closed}
        onChange={(event) => typeAnswer(event.target.value)}
      />
    </li>
  );
}

export default function LiveEntryAnswers(props: LiveEntryAnswersProps): React.ReactElement {
  const { questions, value, onChange } = props;
  return (
    <fieldset disabled={props.disabled} className="space-y-3">
      <legend className="font-semibold">Answers</legend>
      <ol className="space-y-4">
        {questions.map((question, index) => (
          <QuestionRow
            key={question.id}
            question={question}
            position={`${index + 1} of ${questions.length}`}
            draft={value[question.id] ?? UNRECORDED}
            onChange={onChange}
          />
        ))}
      </ol>
    </fieldset>
  );
}
