"use client";
/**
 * The interview console's add-invitations form (EBATT-728 Sprint 7, spec §3 step 5, §4.5, §4.6,
 * amendments A8, A12, A13). The body is always invitationBatchBody's: one non-blank line per
 * invitation, `email, name, organisation`, and one channel role for the whole batch (PROVISIONAL,
 * A8). A parser refusal is shown and nothing is sent. The route stores the whole batch as draft in
 * one statement or refuses all of it (invitation-queries.ts createInvitations), so on a 201 the
 * count shown is the batch sent. Adding sends no email. On a refusal the server's message is shown,
 * with the addresses a 409 invitation_exists names or a 400's "Line N: field" lines (A8).
 * A registration cohort gets the §4.5 sentence instead; a closed cohort gets no form. All copy is
 * draft (A12). From Sprint 8 the invitation table mounts it and re-reads its rows on onAdded.
 */
import { useState } from "react";
import type { InterviewCohort } from "@/lib/interviews/types";
import {
  OPERATOR_INVITATION_BATCH_MAX, createInvitationsRequest, invitationBatchBody, invitationIssueLines,
  sendOperatorRequest, type OperatorCall,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_CHANNEL_ROLES, isRegistrationCohortKind, type InterviewChannelRole } from "@/lib/interviews/vocab";
import { buttonClassName, fieldClassName, toneTextClassName } from "@/components/ui/control-classes";

/** §4.5 (draft wording, A12): invitations/route.ts:101-105 refuses invitations to these cohorts. */
export const REGISTRATION_NO_INVITATIONS = "Registration cohorts are filled by sign-up and take no invitations.";
export const INVITATION_LINES_LABEL =
  `One invitation per line, at most ${OPERATOR_INVITATION_BATCH_MAX}: email, name, organisation (name and organisation optional)`;

/** The 201 sentence: what was stored, and nothing about sending. */
export function invitationsAddedText(count: number): string {
  return `Added ${count} ${count === 1 ? "invitation" : "invitations"} as draft.`;
}

type Refused = Extract<OperatorCall<unknown>, { ok: false }>;

/** A8: the addresses a 409 invitation_exists names, or a 400's row fields; otherwise none. */
function refusalLines(call: Refused): string[] {
  const emails = call.details.emails;
  if (call.code === "invitation_exists" && Array.isArray(emails)) {
    return emails.filter((email): email is string => typeof email === "string");
  }
  return call.status === 400 ? invitationIssueLines(call.details) : [];
}

interface Refusal {
  message: string;
  lines: string[];
}

function RefusalAlert({ refusal }: { refusal: Refusal }): React.ReactElement {
  return (
    <div role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>
      <p>{refusal.message}</p>
      {refusal.lines.length === 0 ? null : (
        <ul>
          {refusal.lines.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
      )}
    </div>
  );
}

interface InvitationAdd {
  busy: boolean;
  refusal: Refusal | null;
  added: string | null;
  add: (text: string, role: InterviewChannelRole) => Promise<boolean>;
}

/** Parse, then send; true only on a 201. A parser refusal sends nothing. */
function useInvitationAdd(cohortId: string): InvitationAdd {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  async function add(text: string, role: InterviewChannelRole): Promise<boolean> {
    setAdded(null);
    const outcome = invitationBatchBody(text, role);
    if (!outcome.ok) {
      setRefusal({ message: outcome.message, lines: [] });
      return false;
    }
    setBusy(true);
    setRefusal(null);
    const call = await sendOperatorRequest<unknown>(createInvitationsRequest(cohortId, outcome.body));
    setBusy(false);
    if (!call.ok) {
      setRefusal({ message: call.message, lines: refusalLines(call) });
      return false;
    }
    setAdded(invitationsAddedText(outcome.body.invitations.length));
    return true;
  }
  return { busy, refusal, added, add };
}

export interface InvitationAddFormProps {
  cohort: InterviewCohort;
  onAdded: () => void;
}

export default function InvitationAddForm({ cohort, onAdded }: InvitationAddFormProps): React.ReactElement | null {
  const [text, setText] = useState("");
  const [role, setRole] = useState<InterviewChannelRole>(INTERVIEW_CHANNEL_ROLES[0]);
  const { busy, refusal, added, add } = useInvitationAdd(cohort.id);
  if (isRegistrationCohortKind(cohort.kind)) {
    return <p className={`text-sm ${toneTextClassName("muted")}`}>{REGISTRATION_NO_INVITATIONS}</p>;
  }
  if (cohort.status !== "open") return null;

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!(await add(text, role))) return;
    setText("");
    onAdded();
  }

  return (
    <form
      aria-labelledby="interview-console-invite"
      className="space-y-2 rounded-sm border border-rim-hair bg-surface-raised p-4"
      onSubmit={(event) => void submit(event)}
    >
      <h3 id="interview-console-invite" className="font-semibold text-ink-bright">Add invitations</h3>
      <label className="block space-y-1 text-sm text-ink-2">
        {INVITATION_LINES_LABEL}
        <textarea className={fieldClassName()} rows={6} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <label className="block space-y-1 text-sm text-ink-2">
        Channel role for every line{" "}
        <select className={fieldClassName()} value={role} onChange={(event) => setRole(event.target.value as InterviewChannelRole)}>
          {INTERVIEW_CHANNEL_ROLES.map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
      </label>
      {refusal === null ? null : <RefusalAlert refusal={refusal} />}
      {added === null ? null : <p role="status" className="text-sm text-ink">{added}</p>}
      <button type="submit" className={buttonClassName({ disabled: busy || text.trim() === "" })} disabled={busy || text.trim() === ""}>
        Add invitations
      </button>
    </form>
  );
}
