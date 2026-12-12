"use client";
/**
 * The 01 §5 record-sheet controls of the review form (EBATT-730 Sprint 4, spec §2.1, §3 step 3).
 * Controlled and stateless: it shows the given form state and hands each edit up as a partial
 * state. ReviewForm (Sprint 5) owns the state, the Save and the messages, and mounts this below the
 * call fields. Option labels are the vocabulary value read through reviewOptionLabel. All copy is draft (A13).
 */
import {
  OPERATOR_REVIEW_SHORT_MAX, OPERATOR_REVIEW_TEXT_MAX, reviewOptionLabel, type ReviewFormInput,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_PAYMENT_FORMS } from "@/lib/interviews/vocab";
import { fieldClassName } from "@/components/ui/control-classes";

/** Spec §3 step 3 wording of the model-change question (PROVISIONAL, A13). */
export const MODEL_CHANGE_QUESTION = "Did the guide's 'changes the model if' condition occur?";

export interface RecordSheetFieldsProps {
  input: ReviewFormInput;
  disabled: boolean;
  onChange: (next: Partial<ReviewFormInput>) => void;
}

/** The closing payment form and the number that makes it a no. */
function ClosingFields({ input, disabled, onChange }: RecordSheetFieldsProps): React.ReactElement {
  return (
    <>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        {"Closing payment form "}
        <select
          className={fieldClassName()}
          value={input.closingPaymentForm}
          disabled={disabled}
          onChange={(event) => onChange({
            closingPaymentForm: event.target.value as ReviewFormInput["closingPaymentForm"],
          })}
        >
          <option value="">Not recorded</option>
          {INTERVIEW_PAYMENT_FORMS.map((value) => <option key={value} value={value}>{reviewOptionLabel(value)}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        {"The number that makes it a no "}
        <input
          type="text"
          className={fieldClassName()}
          value={input.closingNoNumber}
          maxLength={OPERATOR_REVIEW_SHORT_MAX}
          disabled={disabled}
          onChange={(event) => onChange({ closingNoNumber: event.target.value })}
        />
      </label>
    </>
  );
}

/** What surprised, whether the guide's model-change condition occurred, and its note. */
function FindingFields({ input, disabled, onChange }: RecordSheetFieldsProps): React.ReactElement {
  return (
    <>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        {"What surprised "}
        <textarea
          className={fieldClassName()}
          value={input.surprised}
          maxLength={OPERATOR_REVIEW_TEXT_MAX}
          disabled={disabled}
          onChange={(event) => onChange({ surprised: event.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        {`${MODEL_CHANGE_QUESTION} `}
        <select
          className={fieldClassName()}
          value={input.modelChangeOccurred}
          disabled={disabled}
          onChange={(event) => onChange({
            modelChangeOccurred: event.target.value as ReviewFormInput["modelChangeOccurred"],
          })}
        >
          <option value="">Not recorded</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        {"Note on the condition "}
        <textarea
          className={fieldClassName()}
          value={input.modelChangeNote}
          maxLength={OPERATOR_REVIEW_TEXT_MAX}
          disabled={disabled}
          onChange={(event) => onChange({ modelChangeNote: event.target.value })}
        />
      </label>
    </>
  );
}

export default function RecordSheetFields(props: RecordSheetFieldsProps): React.ReactElement {
  return (
    <fieldset className="space-y-2 rounded-sm border border-rim-hair bg-surface p-3">
      <legend className="font-semibold">Record sheet</legend>
      <ClosingFields {...props} />
      <FindingFields {...props} />
    </fieldset>
  );
}
