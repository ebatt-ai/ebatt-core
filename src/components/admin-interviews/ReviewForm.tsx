"use client";
/**
 * The confirming call and record sheet (EBATT-730 Sprint 5, spec §3 step 3, amendments A4, A7, A12, A13).
 * Opens filled from the stored review. Save sends reviewFormBody's body through reviewRequest; a body
 * the form cannot send shows its reason and sends nothing. PUT replaces every field, so the call and
 * the record sheet (RecordSheetFields) are saved together. "Saved" shows only after a 200 and goes on
 * the next edit. A refusal shows the server's message and the refused field names; a stale refusal
 * asks the read above to re-read (A4); a 200 asks the list to re-read. Unsaved edits are reported up
 * (A12). Without super_admin the controls are disabled with the role note; the server refuses anyway
 * (review/route.ts:23). Sprint 6 mounts it in ResponseDetail; until then it is rendered only by its tests.
 */
import { useEffect, useState } from "react";
import type { InterviewReview } from "@/lib/interviews/response-types";
import {
  OPERATOR_RECORD_ROLE_NOTE, OPERATOR_REVIEW_TEXT_MAX, isStaleRefusal, reviewCallDateMax, reviewFormBody,
  reviewFormInput, reviewOptionLabel, reviewRefusalText, reviewRequest, sendOperatorRequest, type ReviewFormInput,
  type ReviewResult,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_CALL_MEDIA } from "@/lib/interviews/vocab";
import { localDateTimeText } from "@/lib/interviews/local-time";
import { buttonClassName, fieldClassName, toneTextClassName } from "@/components/ui/control-classes";
import { actorText } from "./GateChecklist";
import RecordSheetFields from "./RecordSheetFields";

const HTTP_OK = 200;
const UNEXPECTED_STATUS = "The server answered without saving; read the response again.";
/** A7 (PROVISIONAL wording, A13): call_held_by is the operator who saves the call (review-writer.ts:78). */
export const REVIEW_HOLDER_SENTENCE = "Saving this form records you as the person who held the call.";
/** A14 (PROVISIONAL wording, A13): the cohort-change fallback for A12. */
export const COHORT_CHANGE_NOTE = "Changing the cohort above discards unsaved changes here.";
/** A12: this form's key in the list's set of forms with unsaved edits. */
const REVIEW_FORM_KEY = "review";

interface Message {
  kind: "saved" | "error";
  text: string;
}

/** A7: who held the stored call and who last saved the record, each with the stored user id. */
function StoredReview({ review, viewerUserId }: {
  review: InterviewReview;
  viewerUserId: string;
}): React.ReactElement {
  return (
    <div className={toneTextClassName("muted")}>
      {review.callHeldAt === null || review.callHeldBy === null ? null : (
        <p>{`Call held on ${review.callHeldAt} by ${actorText(review.callHeldBy, viewerUserId)}.`}</p>
      )}
      <p>
        {`Last saved by ${actorText(review.recordedBy, viewerUserId)} at `}
        <time dateTime={review.updatedAt}>{localDateTimeText(review.updatedAt)}</time>.
      </p>
    </div>
  );
}

interface CallFieldsProps {
  input: ReviewFormInput;
  disabled: boolean;
  onChange: (next: Partial<ReviewFormInput>) => void;
}

/** The call's date, how it was held and its notes. */
function CallFields({ input, disabled, onChange }: CallFieldsProps): React.ReactElement {
  return (
    <>
      <label className="flex flex-col gap-1 text-ink-2">
        {"Call date "}
        <input
          type="date"
          className={fieldClassName()}
          value={input.callDate}
          max={reviewCallDateMax(new Date())}
          disabled={disabled}
          onChange={(event) => onChange({ callDate: event.target.value })}
        />
      </label>
      <p className={toneTextClassName("muted")}>{REVIEW_HOLDER_SENTENCE}</p>
      <label className="flex flex-col gap-1 text-ink-2">
        {"How the call was held "}
        <select
          className={fieldClassName()}
          value={input.callMedium}
          disabled={disabled}
          onChange={(event) => onChange({ callMedium: event.target.value as ReviewFormInput["callMedium"] })}
        >
          <option value="">Not held yet</option>
          {INTERVIEW_CALL_MEDIA.map((value) => <option key={value} value={value}>{reviewOptionLabel(value)}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-ink-2">
        {"Call notes "}
        <textarea
          className={fieldClassName()}
          value={input.callNotes}
          maxLength={OPERATOR_REVIEW_TEXT_MAX}
          disabled={disabled}
          onChange={(event) => onChange({ callNotes: event.target.value })}
        />
      </label>
    </>
  );
}

export interface ReviewFormProps {
  responseId: string;
  review: InterviewReview | null;
  canRecord: boolean;
  viewerUserId: string;
  onStale: () => void;
  onSaved: () => void;
  onDirtyChange: (form: string, dirty: boolean) => void;
}

interface ReviewFormState {
  input: ReviewFormInput;
  stored: InterviewReview | null;
  message: Message | null;
  busy: boolean;
  dirty: boolean;
  edit: (next: Partial<ReviewFormInput>) => void;
  save: () => Promise<void>;
}

/** The form's state and Save (spec S3 key function): "Saved" only from a 200, gone on the next edit. */
function useReviewForm(props: ReviewFormProps): ReviewFormState {
  const { responseId, review, onStale, onSaved } = props;
  const [input, setInput] = useState<ReviewFormInput>(() => reviewFormInput(review));
  const [stored, setStored] = useState<InterviewReview | null>(review);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(input) !== JSON.stringify(reviewFormInput(stored));

  function edit(next: Partial<ReviewFormInput>): void {
    setInput((current) => ({ ...current, ...next }));
    setMessage((current) => (current?.kind === "saved" ? null : current));
  }

  async function save(): Promise<void> {
    const outcome = reviewFormBody(input);
    if (!outcome.ok) {
      setMessage({ kind: "error", text: outcome.message });
      return;
    }
    setBusy(true);
    setMessage(null);
    const call = await sendOperatorRequest<ReviewResult>(reviewRequest(responseId, outcome.body));
    setBusy(false);
    if (!call.ok) {
      setMessage({ kind: "error", text: reviewRefusalText(call.message, call.details) });
      if (isStaleRefusal(call.code)) onStale();
      return;
    }
    if (call.status !== HTTP_OK) {
      setMessage({ kind: "error", text: UNEXPECTED_STATUS });
      return;
    }
    setInput(reviewFormInput(call.result.review));
    setStored(call.result.review);
    setMessage({ kind: "saved", text: "Saved" });
    onSaved();
  }

  return { input, stored, message, busy, dirty, edit, save };
}

export default function ReviewForm(props: ReviewFormProps): React.ReactElement {
  const { canRecord, viewerUserId, onDirtyChange } = props;
  const { input, stored, message, busy, dirty, edit, save } = useReviewForm(props);
  const disabled = busy || !canRecord;

  useEffect(() => {
    onDirtyChange(REVIEW_FORM_KEY, dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(REVIEW_FORM_KEY, false), [onDirtyChange]);

  return (
    <section aria-labelledby="interview-console-review" className="space-y-3 rounded-sm border border-rim-hair bg-surface p-4 text-sm">
      <h4 id="interview-console-review" className="font-semibold">Confirming call and record sheet</h4>
      {canRecord ? null : <p className={toneTextClassName("warn")}>{OPERATOR_RECORD_ROLE_NOTE}</p>}
      {stored === null ? null : <StoredReview review={stored} viewerUserId={viewerUserId} />}
      <CallFields input={input} disabled={disabled} onChange={edit} />
      <RecordSheetFields input={input} disabled={disabled} onChange={edit} />
      {dirty ? <p className={toneTextClassName("warn")}>{COHORT_CHANGE_NOTE}</p> : null}
      <button type="button" className={buttonClassName({ variant: "primary" })} disabled={disabled} onClick={() => void save()}>Save</button>
      {message?.kind === "saved" ? <p role="status" className={toneTextClassName("ok")}>{message.text}</p> : null}
      {message?.kind === "error" ? <p role="alert" className={toneTextClassName("error")}>{message.text}</p> : null}
    </section>
  );
}
