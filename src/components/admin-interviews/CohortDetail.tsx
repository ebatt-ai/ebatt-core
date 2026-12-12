"use client";
/**
 * The interview console's cohort detail (EBATT-728 Sprint 4, spec §3 step 3, §4.3, §4.5, amendments
 * A2, A7, A12). From EBATT-828 the read is lifted into useCohortDetail and the screen is split into
 * CohortHeader, CohortSetupView and CohortInvitationsView; ConsoleClient composes them around the
 * persistent header and the tabs (§4.5).
 *
 * The AI box and Close cohort send patchCohortRequest; the screen then shows the PATCH response's
 * stored cohort and gate, never the click, and the parent re-reads its list. All copy is draft (A12).
 * The launch-gate panel (GateChecklist) sits in the setup view below the gate line; a stored gate
 * write there replaces this detail's gate with the server's, so the gate line follows. The setup view
 * gets the viewer's user id (A10); the invitations view mounts the table (which holds the add form)
 * and re-reads after its 409 (A7).
 */
import { useState } from "react";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import type { InterviewCohort } from "@/lib/interviews/types";
import {
  GATE_REASON_TEXT, OPERATOR_AI_UNRELEASED_NOTE, patchCohortRequest,
  sendOperatorRequest,
  type CohortDetailResult, type CohortPatchBody, type OperatorCall,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_AI_SCRIPT_NOTE, isRegistrationCohortKind } from "@/lib/interviews/vocab";
import {
  buttonClassName, choiceClassName, choiceControlClassName, toneTextClassName,
} from "@/components/ui/control-classes";
import { COHORT_KIND_LABELS } from "./CohortList";
import GateChecklist from "./GateChecklist";
import InvitationTable from "./InvitationTable";

/** §4.5: why a registration cohort's AI box is disabled. */
export const REGISTRATION_AI_REASON = "Registration cohorts do not use the AI interviewer.";
/** A7 (PROVISIONAL wording, A12): asked before a close is sent. */
export const CLOSE_COHORT_QUESTION = "Close this cohort? Nothing in it can be sent afterwards.";

/** The stored fields, each a stored value or the fixed word for one. */
function CohortFields({ cohort }: { cohort: InterviewCohort }): React.ReactElement {
  return (
    <dl className="grid grid-cols-2 gap-1 text-sm">
      <dt>Guide</dt>
      <dd>{cohort.guideId}</dd>
      <dt>Kind</dt>
      <dd>{COHORT_KIND_LABELS[cohort.kind]}</dd>
      <dt>Status</dt>
      <dd>{cohort.status}</dd>
    </dl>
  );
}

/** Spec S3 test 5 and S4 test 9: the derived state, and the reason's sentence while unconfirmed. */
function GateLine({ gate }: { gate: InterviewGateState }): React.ReactElement {
  return (
    <div className="text-sm">
      <p>{gate.confirmed ? "Launch gate: confirmed" : "Launch gate: not confirmed"}</p>
      {gate.confirmed || gate.reason === null ? null : <p>{GATE_REASON_TEXT[gate.reason]}</p>}
    </div>
  );
}

interface AiFieldProps {
  checked: boolean;
  registration: boolean;
  busy: boolean;
  aiModeReleased: boolean;
  onToggle: (next: boolean) => void;
}

/** The stored aiEnabled as a controlled box: a click changes nothing until the PATCH answers (A2). */
function AiField({ checked, registration, busy, aiModeReleased, onToggle }: AiFieldProps): React.ReactElement {
  return (
    <div className="text-sm">
      <label className={choiceClassName()}>
        <input
          type="checkbox"
          className={choiceControlClassName()}
          checked={checked}
          disabled={busy || registration}
          onChange={(event) => onToggle(event.target.checked)}
        />
        {" "}AI interviewer enabled for this cohort
      </label>
      {registration ? <p className={toneTextClassName("muted")}>{REGISTRATION_AI_REASON}</p> : null}
      {aiModeReleased
        ? <p className={toneTextClassName("warn")}>{INTERVIEW_AI_SCRIPT_NOTE}</p>
        : <p className={toneTextClassName("warn")}>{OPERATOR_AI_UNRELEASED_NOTE}</p>}
    </div>
  );
}

interface CloseControlProps {
  busy: boolean;
  onClose: () => void;
}

/** A7: Close cohort asks first; only "Yes, close it" sends the PATCH. */
function CloseControl({ busy, onClose }: CloseControlProps): React.ReactElement {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        className={buttonClassName({ variant: "secondary", size: "sm" })}
        disabled={busy}
        onClick={() => setAsking(true)}
      >
        Close cohort
      </button>
    );
  }
  return (
    <div role="group" aria-label="Confirm close" className="text-sm">
      <p>{CLOSE_COHORT_QUESTION}</p>
      <button
        type="button"
        className={buttonClassName({ variant: "danger", size: "sm" })}
        disabled={busy}
        onClick={onClose}
      >
        Yes, close it
      </button>{" "}
      <button
        type="button"
        className={buttonClassName({ variant: "secondary", size: "sm" })}
        disabled={busy}
        onClick={() => setAsking(false)}
      >
        Keep it open
      </button>
    </div>
  );
}

/** The persistent header: the cohort name and its stored fields, above the tabs in Sprint 2. */
export function CohortHeader({ cohort }: { cohort: InterviewCohort }): React.ReactElement {
  return (
    <section aria-labelledby="interview-console-detail" className="space-y-2">
      <h2 id="interview-console-detail" className="text-lg font-semibold">{`Cohort: ${cohort.name}`}</h2>
      <CohortFields cohort={cohort} />
    </section>
  );
}

export interface CohortSetupViewProps {
  cohortId: string;
  detail: CohortDetailResult;
  error: string | null;
  setDetail: React.Dispatch<React.SetStateAction<CohortDetailResult | null>>;
  setError: (error: string | null) => void;
  applyResult: (forId: string, call: OperatorCall<CohortDetailResult>) => boolean;
  onChanged: () => void;
  aiModeReleased: boolean;
  canWriteGate: boolean;
  viewerUserId: string;
}

/** The gate line, the launch-gate panel, the AI setting and Close cohort for one cohort. */
export function CohortSetupView({
  cohortId, detail, error, setDetail, setError, applyResult, onChanged,
  aiModeReleased, canWriteGate, viewerUserId,
}: CohortSetupViewProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const { cohort, gate } = detail;

  /** Spec S3 key function: show the stored values the PATCH returns; on a refusal, its message. */
  async function patch(body: CohortPatchBody): Promise<void> {
    setBusy(true);
    setError(null);
    const call = await sendOperatorRequest<CohortDetailResult>(patchCohortRequest(cohortId, body));
    setBusy(false);
    if (applyResult(cohortId, call)) onChanged();
  }

  return (
    <section data-testid="cohort-setup-view" className="space-y-3">
      <GateLine gate={gate} />
      <GateChecklist
        cohortId={cohortId}
        canWriteGate={canWriteGate}
        viewerUserId={viewerUserId}
        onGateChanged={(next) => setDetail((current) => (current === null ? current : { ...current, gate: next }))}
      />
      <AiField
        checked={cohort.aiEnabled}
        registration={isRegistrationCohortKind(cohort.kind)}
        busy={busy}
        aiModeReleased={aiModeReleased}
        onToggle={(next) => void patch({ aiEnabled: next })}
      />
      {cohort.status === "open" ? <CloseControl busy={busy} onClose={() => void patch({ status: "closed" })} /> : null}
      {error === null ? null : <p role="alert" className={`text-sm ${toneTextClassName("error")}`}>{error}</p>}
    </section>
  );
}

export interface CohortInvitationsViewProps {
  cohort: InterviewCohort;
  gate: InterviewGateState;
  onGateRefused: () => void;
}

/** The invitation table for one cohort; a 409 gate refusal bubbles up as `onGateRefused`. */
export function CohortInvitationsView({
  cohort, gate, onGateRefused,
}: CohortInvitationsViewProps): React.ReactElement {
  return (
    <div className="space-y-2">
      <InvitationTable cohort={cohort} gate={gate} onGateRefused={onGateRefused} />
    </div>
  );
}
