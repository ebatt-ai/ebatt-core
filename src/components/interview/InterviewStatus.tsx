"use client";

/**
 * EBATT-716 Sprint 3 (SPEC §4.4 + §3 steps 1, 2, 6): the states `/interview` renders outside the
 * answering flow — loading, signed out, signed in without an invitation, answers recorded, and a
 * load failure. The answering states are placeholders until Sprints 4-6. And, since EBATT-742, a
 * later visit after a withdrawal (`withdrawn_earlier`: the server's date and pending-file count,
 * never deletion counts).
 *
 * Every string here is pinned by the component tests. No string claims a legal outcome: the
 * recorded state is rendered only from the server's own `stage`, and the notice's legal status is
 * not this file's subject (SPEC §5 case 6, amendment A7).
 */
import Link from "next/link";
import { buttonClassName } from "@/components/ui/control-classes";
import type { WithdrawalResult } from "@/lib/interviews/withdrawal-bodies"; // import type ONLY
import { localDayText } from "@/lib/interviews/local-time";
import { ALERT_CLASS, CARD_CLASS } from "./card-class";
import WithdrawPanel from "./WithdrawPanel";

export type InterviewStatusKind =
  | { kind: "loading" }
  | { kind: "signed_out" }
  | { kind: "no_invitation"; signedInAs: string | null }
  | { kind: "withdrawn_earlier"; withdrawnAt: string | null; artefactsPendingDeletion: number }
  | { kind: "complete"; completedAt: string | null;
      copyEmail?: { status: "sent" | "failed"; address: string | null } | null;
      credits?: number | null;
      onWithdrawn?: (result: WithdrawalResult) => void }
  | { kind: "withdrawn"; result: WithdrawalResult }
  | { kind: "error"; message: string };

const SIGNUP_HREF = "/auth/signup?returnTo=%2Finterview";
const LOGIN_HREF = "/auth/login?returnTo=%2Finterview";
const OPERATOR_EMAIL = "hello@ebatt.ai";

/** EBATT-720 A2: pinned word for word; true after any withdrawal, before consent or after. */
const KEPT_RECORD =
  "We keep a record that you withdrew and our invitation (address, name and firm), so that we " +
  "do not invite you again. Your ebatt.ai account is unchanged.";

/** SPEC §3 step 1: who is asking, both ways in, and the two limits of the invitation link. */
function SignedOutState(): React.ReactElement {
  return (
    <>
      <h1 className="text-2xl text-ink-bright">Your interview with eBatt Limited</h1>
      <p className="mt-2 text-ink">
        We are deciding what to build next and want to understand how firms like yours work today.
      </p>
      <p className="mt-2 text-ink">Sign in to answer. If you do not have an account, create one first.</p>
      <p className="mt-2 text-ink">
        <Link href={SIGNUP_HREF} className={buttonClassName({ variant: "secondary" })}>
          Create an account
        </Link>{" "}
        <Link href={LOGIN_HREF} className={buttonClassName({ variant: "secondary" })}>Sign in</Link>
      </p>
      <h2 className="mt-6 text-lg text-ink-bright">Before you start</h2>
      <p className="mt-2 text-ink">
        After you confirm your email, open the invitation link again: the return to this page
        works only in the browser where you started.
      </p>
      <p className="mt-2 text-ink">
        An account created on a partner&apos;s site cannot be used here. Write to {OPERATOR_EMAIL}{" "}
        and we will record your interview another way.
      </p>
    </>
  );
}

/** SPEC §3 step 2: signed in, but the address holds no `sent` invitation. */
function NoInvitationState(props: { signedInAs: string | null }): React.ReactElement {
  return (
    <>
      <h1 className="text-2xl text-ink-bright">No interview invitation</h1>
      {props.signedInAs !== null && (
        <p className="mt-2 text-ink">You are signed in as <span>{props.signedInAs}</span>.</p>
      )}
      <p className="mt-2 text-ink">
        If you expected an invitation, write to {OPERATOR_EMAIL} and we will check.
      </p>
    </>
  );
}

/** SPEC §3 step 6: the server reports stage `complete`; the date is the one it observed. */
function CompleteState(props: {
  completedAt: string | null;
  copyEmail?: { status: "sent" | "failed"; address: string | null } | null;
  credits?: number | null;
  onWithdrawn?: (result: WithdrawalResult) => void;
}): React.ReactElement {
  return (
    <>
      <div className={CARD_CLASS}>
        <h1 className="text-2xl text-ink-bright">Your answers are recorded</h1>
        {props.completedAt === null ? (
          <p className="mt-2 text-ink">The date was not recorded.</p>
        ) : (
          <p className="mt-2 text-ink">
            Recorded on{" "}
            <time dateTime={props.completedAt}>{localDayText(props.completedAt)}</time>.
          </p>
        )}
        {props.copyEmail?.status === "sent" && props.copyEmail.address !== null ? (
          <p className="mt-2 text-ink">We have emailed a copy to {props.copyEmail.address}.</p>
        ) : (
          <p className="mt-2 text-ink">
            Write to {OPERATOR_EMAIL} if your copy does not arrive.
          </p>
        )}
        {typeof props.credits === "number" && props.credits > 0 ? (
          <p className="mt-2 text-ink">
            We have added {props.credits} free report credits to your ebatt.ai account.
          </p>
        ) : null}
      </div>
      {props.onWithdrawn !== undefined && <WithdrawPanel onWithdrawn={props.onWithdrawn} />}
    </>
  );
}

/** EBATT-720: every number is the server's count from the 200, never a fixed sentence (A2). */
function WithdrawnState(props: { result: WithdrawalResult }): React.ReactElement {
  const { deleted, artefactsPendingDeletion } = props.result;
  const lines: readonly [string, number][] = [
    ["Answers deleted", deleted.answers],
    ["Consent records deleted", deleted.consents],
    ["Conversation messages deleted", deleted.messages],
    ["Staff notes and judgements deleted", deleted.reviews + deleted.verdicts],
    ["Uploaded files deleted", deleted.artefactRows],
  ];
  return (
    <>
      <h1 className="text-2xl text-ink-bright">You have withdrawn from this interview</h1>
      <ul className="mt-2 list-disc pl-5 text-ink">
        {lines.map(([label, count]) => <li key={label}>{label}: {count}</li>)}
      </ul>
      <PendingFilesAlert count={artefactsPendingDeletion} />
      <p className="mt-2 text-ink">{KEPT_RECORD}</p>
    </>
  );
}

/** EBATT-727 / EBATT-742: shown only when the server counts files still waiting to be deleted. */
function PendingFilesAlert(props: { count: number }): React.ReactElement | null {
  if (props.count <= 0) return null;
  return (
    <p role="alert" className="mt-2 text-ink">
      Uploaded files not yet deleted: {props.count}. Write to {OPERATOR_EMAIL}.
    </p>
  );
}

/**
 * EBATT-742 (A9(g), A-4): a later visit after a withdrawal. No counts: the rows are gone and a number
 * would be invented. Nothing says answers were deleted, because a withdrawal before consent had none.
 */
function WithdrawnEarlierState(props: {
  withdrawnAt: string | null;
  artefactsPendingDeletion: number;
}): React.ReactElement {
  return (
    <>
      <h1 className="text-2xl text-ink-bright">You have withdrawn from this interview</h1>
      {props.withdrawnAt !== null && (
        <p className="mt-2 text-ink">
          Withdrawn on{" "}
          <time dateTime={props.withdrawnAt}>{localDayText(props.withdrawnAt)}</time>.
        </p>
      )}
      <PendingFilesAlert count={props.artefactsPendingDeletion} />
      <p className="mt-2 text-ink">{KEPT_RECORD}</p>
    </>
  );
}

/** The server's own message is the alert: it names what failed, so nothing is re-worded here. */
function ErrorState(props: { message: string }): React.ReactElement {
  return (
    <>
      <h1 className="text-2xl text-ink-bright">This page could not be loaded</h1>
      <p role="alert" className={ALERT_CLASS}>{props.message}</p>
      <p className="mt-2 text-ink">Write to {OPERATOR_EMAIL} if this keeps happening.</p>
    </>
  );
}

/** The entry and terminal states of `/interview`; the answering flow replaces its placeholder. */
export default function InterviewStatus(props: InterviewStatusKind): React.ReactElement {
  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      {props.kind === "loading" && (
        <div className={CARD_CLASS}><p role="status">Loading your interview…</p></div>
      )}
      {props.kind === "signed_out" && (
        <div className={CARD_CLASS}><SignedOutState /></div>
      )}
      {props.kind === "no_invitation" && (
        <div className={CARD_CLASS}><NoInvitationState signedInAs={props.signedInAs} /></div>
      )}
      {props.kind === "withdrawn_earlier" && (
        <div className={CARD_CLASS}>
          <WithdrawnEarlierState withdrawnAt={props.withdrawnAt}
            artefactsPendingDeletion={props.artefactsPendingDeletion} />
        </div>
      )}
      {props.kind === "complete" && (
        <CompleteState completedAt={props.completedAt} copyEmail={props.copyEmail}
          credits={props.credits} onWithdrawn={props.onWithdrawn} />
      )}
      {props.kind === "withdrawn" && (
        <div className={CARD_CLASS}><WithdrawnState result={props.result} /></div>
      )}
      {props.kind === "error" && (
        <div className={CARD_CLASS}><ErrorState message={props.message} /></div>
      )}
    </main>
  );
}
