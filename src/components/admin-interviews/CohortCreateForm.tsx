"use client";
/**
 * The interview console's create-cohort form (EBATT-728 Sprint 3, spec §4.3, amendments A2, A12).
 * The body is always cohortCreateBody's: a registration kind sends guide NS and no AI interviewer
 * (cohorts/route.ts:33-38). On a 201 the parent gets the stored cohort; on a refusal the server's
 * message is shown and nothing else changes. All copy is draft (A12).
 */
import { useState } from "react";
import type { InterviewCohort } from "@/lib/interviews/types";
import {
  OPERATOR_AI_UNRELEASED_NOTE, cohortCreateBody, createCohortRequest,
  sendOperatorRequest,
  type CohortCreatedResult,
} from "@/lib/interviews/operator-api";
import {
  INTERVIEW_AI_SCRIPT_NOTE, INTERVIEW_COHORT_KINDS, INTERVIEW_GUIDE_IDS, INTERVIEW_REGISTRATION_GUIDE_ID,
  isRegistrationCohortKind,
  type InterviewCohortKind, type InterviewGuideId,
} from "@/lib/interviews/vocab";
import { COHORT_KIND_LABELS } from "./CohortList";
import {
  buttonClassName, choiceClassName, choiceControlClassName, fieldClassName, toneTextClassName,
} from "@/components/ui/control-classes";

/** cohorts/route.ts NAME_MAX. */
const COHORT_NAME_MAX = 120;
const INVITED_GUIDES: readonly InterviewGuideId[] = INTERVIEW_GUIDE_IDS.filter(
  (id) => id !== INTERVIEW_REGISTRATION_GUIDE_ID,
);
const REGISTRATION_GUIDES: readonly InterviewGuideId[] = [INTERVIEW_REGISTRATION_GUIDE_ID];

export interface CohortCreateFormProps {
  onCreated: (cohort: InterviewCohort) => void;
  aiModeReleased: boolean;
}

export default function CohortCreateForm({ onCreated, aiModeReleased }: CohortCreateFormProps): React.ReactElement {
  const [kind, setKind] = useState<InterviewCohortKind>("invited");
  const [guideId, setGuideId] = useState<InterviewGuideId>("A1");
  const [name, setName] = useState("");
  const [aiEnabled, setAiEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const registration = isRegistrationCohortKind(kind);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const body = cohortCreateBody({ kind, guideId, name, aiEnabled });
    const call = await sendOperatorRequest<CohortCreatedResult>(createCohortRequest(body));
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setName("");
    setAiEnabled(false);
    onCreated(call.result.cohort);
  }

  return (
    <form aria-labelledby="interview-console-create" className="space-y-4 rounded-sm border border-rim-hair bg-surface-raised p-4" onSubmit={(event) => void submit(event)}>
      <h2 id="interview-console-create" className="text-lg font-semibold text-ink-bright">New cohort</h2>
      <label className="block space-y-1 text-sm text-ink-2">
        Kind{" "}
        <select className={fieldClassName()} value={kind} onChange={(event) => setKind(event.target.value as InterviewCohortKind)}>
          {INTERVIEW_COHORT_KINDS.map((value) => (
            <option key={value} value={value}>{COHORT_KIND_LABELS[value]}</option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-sm text-ink-2">
        Guide{" "}
        <select
          className={fieldClassName()}
          value={registration ? INTERVIEW_REGISTRATION_GUIDE_ID : guideId}
          onChange={(event) => setGuideId(event.target.value as InterviewGuideId)}
        >
          {(registration ? REGISTRATION_GUIDES : INVITED_GUIDES).map((id) => (
            <option key={id} value={id}>{id}</option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-sm text-ink-2">
        Name{" "}
        <input className={fieldClassName()} value={name} maxLength={COHORT_NAME_MAX} onChange={(event) => setName(event.target.value)} />
      </label>
      {registration ? null : (
        <div className="text-sm">
          <label className={choiceClassName()}>
            <input type="checkbox" className={choiceControlClassName()} checked={aiEnabled} onChange={(event) => setAiEnabled(event.target.checked)} />
            {" "}Enable the AI interviewer for this cohort
          </label>
          {aiModeReleased
            ? <p className={toneTextClassName("warn")}>{INTERVIEW_AI_SCRIPT_NOTE}</p>
            : <p className={toneTextClassName("warn")}>{OPERATOR_AI_UNRELEASED_NOTE}</p>}
        </div>
      )}
      {error === null ? null : <p role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>{error}</p>}
      <button type="submit" className={buttonClassName({ disabled: busy || name.trim() === "" })} disabled={busy || name.trim() === ""}>Create cohort</button>
    </form>
  );
}
