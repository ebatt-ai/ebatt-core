"use client";
/**
 * One verdict row per goal hypothesis of the response's guide (EBATT-730 Sprint 7, spec §3 step 4,
 * amendments A4, A6, A7, A12, A13). Each row opens from its stored verdict or blank (A7) and saves
 * alone; "Saved" shows only after a 200 and goes on the next edit. A stale refusal re-reads the read
 * above (A4), a 200 re-reads the list, and unsaved edits are reported up per row (A12). OA-12: nothing
 * here reads an answer's text or summary, so nothing suggests or pre-fills a verdict.
 */
import { useEffect, useState } from "react";
import type { InterviewVerdict } from "@/lib/interviews/response-types";
import {
  OPERATOR_RECORD_ROLE_NOTE, OPERATOR_VERDICT_EVIDENCE_MAX, isStaleRefusal, reviewOptionLabel,
  reviewRefusalText, sendOperatorRequest, verdictFormBody, verdictFormInput, verdictRequest,
  type ResponseDetailResult, type VerdictFormInput, type VerdictResult,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_VERDICT_VALUES } from "@/lib/interviews/vocab";
import { localDateTimeText } from "@/lib/interviews/local-time";
import { buttonClassName, fieldClassName, toneTextClassName } from "@/components/ui/control-classes";
import { actorText } from "./GateChecklist";
import { COHORT_CHANGE_NOTE } from "./ReviewForm";

const HTTP_OK = 200;
const UNEXPECTED_STATUS = "The server answered without saving; read the response again.";
/** The form's fixed sentences: OA-12, A6 (needs survey) and spec S4 (PROVISIONAL wording, A13). */
export const VERDICT_OWNER_SENTENCE = "Verdicts are the owner's record (OA-12). Nothing here suggests or fills one.";
export const NS_VERDICT_SENTENCE = "The needs survey records no verdict.";
export const NO_BANK_SENTENCE = "This response's question set is not in the bank; no verdict can be recorded here.";
export const NO_GOALS_SENTENCE = "This guide has no goal hypotheses; it records no verdict.";
export const INCOMPLETE_SENTENCE = "A verdict is recorded once the response is complete.";

interface Message {
  kind: "saved" | "error";
  text: string;
}

interface LinkOption {
  value: string;
  label: string;
}

/** The rows' link choices: this response's answers, then its stored files (spec S4). */
function linkOptions(detail: ResponseDetailResult): LinkOption[] {
  return [
    ...detail.answers.map((answer) => ({
      value: `answer:${answer.id}`,
      label: `Answer ${answer.questionId}`,
    })),
    ...detail.artefacts.map((artefact) => ({
      value: `artefact:${artefact.id}`,
      label: `File ${artefact.fileName}`,
    })),
  ];
}

/** Why no row renders, or null when the guide's goal hypotheses get rows (A6 first). */
function noRowsSentence(detail: ResponseDetailResult): string | null {
  if (detail.response.guideId === "NS") return NS_VERDICT_SENTENCE;
  if (detail.bank === null) return NO_BANK_SENTENCE;
  return detail.bank.goalHypotheses.length === 0 ? NO_GOALS_SENTENCE : null;
}

export interface VerdictFormProps {
  detail: ResponseDetailResult;
  canRecord: boolean;
  viewerUserId: string;
  onStale: () => void;
  onSaved: () => void;
  onDirtyChange: (form: string, dirty: boolean) => void;
}

interface VerdictRowProps extends Omit<VerdictFormProps, "detail" | "canRecord"> {
  responseId: string;
  hypothesisId: string;
  verdict: InterviewVerdict | null;
  links: readonly LinkOption[];
  disabled: boolean;
}

interface VerdictRowState {
  input: VerdictFormInput;
  stored: InterviewVerdict | null;
  message: Message | null;
  busy: boolean;
  dirty: boolean;
  edit: (next: Partial<VerdictFormInput>) => void;
  save: () => Promise<void>;
}

/** One row's state and Save (spec S4 key function): "Saved" only from a 200, gone on the next edit. */
function useVerdictRow(props: VerdictRowProps): VerdictRowState {
  const { responseId, hypothesisId, verdict, onStale, onSaved } = props;
  const [input, setInput] = useState<VerdictFormInput>(() => verdictFormInput(hypothesisId, verdict));
  const [stored, setStored] = useState<InterviewVerdict | null>(verdict);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(input) !== JSON.stringify(verdictFormInput(hypothesisId, stored));

  function edit(next: Partial<VerdictFormInput>): void {
    setInput((current) => ({ ...current, ...next }));
    setMessage((current) => (current?.kind === "saved" ? null : current));
  }

  async function save(): Promise<void> {
    const outcome = verdictFormBody(input);
    if (!outcome.ok) {
      setMessage({ kind: "error", text: outcome.message });
      return;
    }
    setBusy(true);
    setMessage(null);
    const call = await sendOperatorRequest<VerdictResult>(verdictRequest(responseId, outcome.body));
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
    setInput(verdictFormInput(hypothesisId, call.result.verdict));
    setStored(call.result.verdict);
    setMessage({ kind: "saved", text: "Saved" });
    onSaved();
  }

  return { input, stored, message, busy, dirty, edit, save };
}

function VerdictRow(props: VerdictRowProps): React.ReactElement {
  const { hypothesisId, links, viewerUserId, onDirtyChange } = props;
  const { input, stored, message, busy, dirty, edit, save } = useVerdictRow(props);
  const formKey = `verdict:${hypothesisId}`;

  useEffect(() => {
    onDirtyChange(formKey, dirty);
  }, [formKey, dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(formKey, false), [formKey, onDirtyChange]);

  return (
    <fieldset disabled={busy || props.disabled} className="space-y-2 rounded-sm border border-rim-hair bg-surface p-3">
      <legend className="px-1 font-medium text-ink-bright">{hypothesisId}</legend>
      {stored === null ? null : (
        <p className={toneTextClassName("muted")}>
          {`Recorded by ${actorText(stored.recordedBy, viewerUserId)} at `}
          <time dateTime={stored.recordedAt}>{localDateTimeText(stored.recordedAt)}</time>.
        </p>
      )}
      <label className="flex flex-col gap-1 text-ink-2">
        {"Verdict "}
        <select
          className={fieldClassName()}
          value={input.verdict}
          onChange={(event) => edit({ verdict: event.target.value as VerdictFormInput["verdict"] })}
        >
          <option value="">Choose a verdict</option>
          {INTERVIEW_VERDICT_VALUES.map((value) => <option key={value} value={value}>{reviewOptionLabel(value)}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-ink-2">
        {"Evidence sentence "}
        <textarea
          className={fieldClassName()}
          value={input.evidenceText}
          maxLength={OPERATOR_VERDICT_EVIDENCE_MAX}
          onChange={(event) => edit({ evidenceText: event.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-ink-2">
        {"Link "}
        <select className={fieldClassName()} value={input.link} onChange={(event) => edit({ link: event.target.value })}>
          <option value="">No link</option>
          {links.map((link) => <option key={link.value} value={link.value}>{link.label}</option>)}
        </select>
      </label>
      {dirty ? <p className={toneTextClassName("warn")}>{COHORT_CHANGE_NOTE}</p> : null}
      <button type="button" className={buttonClassName({ variant: "primary" })} onClick={() => void save()}>Save</button>
      {message?.kind === "saved" ? <p role="status" className={toneTextClassName("ok")}>{message.text}</p> : null}
      {message?.kind === "error" ? <p role="alert" className={toneTextClassName("error")}>{message.text}</p> : null}
    </fieldset>
  );
}

export default function VerdictForm(props: VerdictFormProps): React.ReactElement {
  const { detail, canRecord, ...callbacks } = props;
  const complete = detail.response.status === "complete";
  const noRows = noRowsSentence(detail);
  const links = linkOptions(detail);

  return (
    <section aria-labelledby="interview-console-verdicts" className="space-y-2 border-t pt-2 text-sm">
      <h4 id="interview-console-verdicts" className="font-semibold">Verdicts</h4>
      <p className={toneTextClassName("muted")}>{VERDICT_OWNER_SENTENCE}</p>
      {noRows === null ? null : <p>{noRows}</p>}
      {noRows !== null || complete ? null : <p className={toneTextClassName("warn")}>{INCOMPLETE_SENTENCE}</p>}
      {noRows !== null || canRecord ? null : <p className={toneTextClassName("warn")}>{OPERATOR_RECORD_ROLE_NOTE}</p>}
      {noRows !== null || detail.bank === null ? null : detail.bank.goalHypotheses.map((hypothesisId) => (
        <VerdictRow
          key={hypothesisId}
          responseId={detail.response.id}
          hypothesisId={hypothesisId}
          verdict={detail.verdicts.find((row) => row.hypothesisId === hypothesisId) ?? null}
          links={links}
          disabled={!complete || !canRecord}
          {...callbacks}
        />
      ))}
    </section>
  );
}
