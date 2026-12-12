"use client";

/**
 * EBATT-716 Sprint 3-5 (SPEC §4.4, §5 S3 cases 7-8, §5 S4 case 10, §5 S5 case 9; A4, A5): the
 * `/interview` page's client entry point. It maps the hook's read model onto `InterviewStatus`,
 * walks the consent stage through `ConsentStep` then `SectorStep`, hands the answering stage to
 * one `QuestionStep` screen at a time, and renders `ReviewSubmit` for the review step. Nothing here
 * claims an answer set is final or submitted: a 200 from `POST /me/complete` re-renders from the
 * reloaded stage instead.
 *
 * The step state is keyed on the accepted notice version (A4): after a 409 `consent_text_changed`
 * reload, `me.consent.text.version` moves, the stored `accepted` no longer matches and the new
 * notice renders, so a stale version cannot be re-sent. The `ready` branch reads only the server's
 * `stage`, `completedAt` and consent view: no question text, guide, question id or bank version
 * reaches the DOM in any branch of the entry states (amendment A8).
 *
 * The answering position lives in `AnsweringFlow`: its opening screen is captured once, on mount,
 * so a `useInterview` reload after a save (which records the screen just saved and changes `me`)
 * does not move the respondent off the screen they are typing on, and "Saved" can render there
 * (A5). A full page reload mounts afresh and still opens the first screen with no recorded answer
 * (SPEC §3 step 5). The review entry (Sprint 7) is reached by `Review answers` or by the last
 * screen's `Next`, and it lists the open screens from the reloaded view (A6). EBATT-876 adds a third
 * entry: the chat close reply's "Go to the review screen" action re-reads `GET /me` before mounting
 * the review with its fresh view.
 *
 * EBATT-732 Sprint 5 (SPEC §3 steps 3-7, §4.3, amendments A1, A5, A9): the answering stage is
 * `AnsweringStage`, which offers `ModeChoice` only to a respondent `interviewerOffered(me)` names
 * (stage, offer and consent all true) and mounts `InterviewChat` or the unchanged `AnsweringFlow`.
 * With `INTERVIEW_AI_MODE_RELEASED` false (A1) the server never offers `ai`, so every real
 * respondent still lands on the form exactly as before; the chat branch is reachable only in tests
 * until the owner's release.
 */
import { useState } from "react";
import { toneTextClassName } from "@/components/ui/control-classes";
import { useInterview } from "@/hooks/useInterview";
import { startBody } from "@/lib/interviews/interview-api";             // runtime: allowed (A3)
import { interviewerOffered } from "@/lib/interviews/interview-chat-request"; // runtime: allowed (S1)
import { answerFor, firstOpenScreen, interviewScreens } from "@/lib/interviews/interview-screens";
import type { AnswerCall, CompleteCall, StartInput } from "@/lib/interviews/interview-api";
import type { InterviewConsentMode } from "@/lib/interviews/vocab";     // import type ONLY
import type { InterviewLoad } from "@/lib/interviews/interview-screens";
import type { RespondentAnswerBody } from "@/lib/interviews/respondent-bodies"; // import type ONLY
import type { RespondentMeView } from "@/lib/interviews/respondent-state";      // import type ONLY
import type { WithdrawalResult } from "@/lib/interviews/withdrawal-bodies";     // import type ONLY
import ConsentStep from "./ConsentStep";
import InterviewChat from "./InterviewChat";
import InterviewStatus from "./InterviewStatus";
import ModeChoice from "./ModeChoice";
import QuestionStep from "./QuestionStep";
import ReviewSubmit from "./ReviewSubmit";
import SectorStep from "./SectorStep";
import WithdrawPanel from "./WithdrawPanel";
import type { InterviewAnswerMode } from "./ModeChoice";

/** The five non-`ready` loads map 1:1 onto the status union (same `kind` discriminant). */
function entryStatus(load: Exclude<InterviewLoad, { kind: "ready" }>): React.ReactElement {
  return <InterviewStatus {...load} />;
}

/** The modes accepted, stamped with the notice version they were accepted for (A4). */
interface Accepted {
  consentTextVersion: string;
  modes: InterviewConsentMode[];
}

/**
 * Stage `answering`: one `QuestionStep` per (guide, question). The opening position is captured
 * once, on mount, so a save's reload (which records the current screen) cannot reseed it past the
 * screen the respondent is on; only a full page reload recomputes it (A5, SPEC §3 step 5).
 * `reviewing` (or no open screen left) is the review entry: `Change` returns to the screen it
 * names, and `onSubmit` is the client's `POST /me/complete` wrapper.
 */
function AnsweringFlow(props: {
  me: RespondentMeView;
  onSave: (body: RespondentAnswerBody) => Promise<AnswerCall>;
  onSubmit: () => Promise<CompleteCall>;
  /** EBATT-876: true only when AnsweringStage entered from the close reply's review action. */
  initialReviewing: boolean;
}): React.ReactElement {
  const screens = interviewScreens(props.me);
  const [index, setIndex] = useState<number | null>(null);
  const [reviewing, setReviewing] = useState(props.initialReviewing);
  const [initial] = useState(() => firstOpenScreen(props.me, screens));
  const current = index ?? initial;
  if (reviewing || current >= screens.length) {
    return (
      <ReviewSubmit me={props.me} screens={screens} onSubmit={props.onSubmit}
        onEdit={(next) => {
          setReviewing(false);
          setIndex(next);
        }} />
    );
  }
  return (
    <QuestionStep screens={screens} index={current}
      answer={answerFor(props.me, screens[current])} onSave={props.onSave}
      onNavigate={setIndex} onReview={() => setReviewing(true)} />
  );
}

/**
 * Stage `answering` with the AI interviewer behind it (EBATT-732 S5, SPEC §3 steps 3-7).
 *
 * `ModeChoice` renders only when `interviewerOffered(props.me)` is true, so a respondent whose
 * cohort does not offer `ai`, who left the box unticked, or who is served a build without the
 * owner's release (A1) gets the unchanged form with no extra screen. `toForm` awaits `reload()`
 * BEFORE the form mounts: `AnsweringFlow` captures its opening screen once, on mount, and every
 * `answerFor` read comes from the re-read view, so the form opens with the AI-recorded answers
 * filled in (SPEC §3 step 6). A failed re-read keeps the old view (`keepReady` in the hook).
 *
 * A9, stated rather than fixed: "Continue with the form" during a stream aborts the request, and
 * whether the abort reaches the Worker is unmeasured, so an answer recorded after the re-read
 * shows only on the next reload.
 */
function AnsweringStage(props: {
  me: RespondentMeView;
  reload: () => Promise<void>;
  onSave: (body: RespondentAnswerBody) => Promise<AnswerCall>;
  onSubmit: () => Promise<CompleteCall>;
}): React.ReactElement {
  const offered = interviewerOffered(props.me);
  const [mode, setMode] = useState<"choose" | InterviewAnswerMode>(offered ? "choose" : "form");
  const [banner, setBanner] = useState<string | null>(null);
  const [startInReview, setStartInReview] = useState(false);
  const toForm = async (message: string | null): Promise<void> => {
    await props.reload();
    setBanner(message);
    setMode("form");
  };
  const toReview = async (): Promise<void> => {
    await props.reload();
    setStartInReview(true);
    setMode("form");
  };
  if (offered && mode === "choose") return <ModeChoice onChoose={setMode} />;
  if (offered && mode === "chat") {
    return (
      <InterviewChat me={props.me} onTurnEnd={props.reload}
        onForm={(message) => void toForm(message)} onReview={toReview} />
    );
  }
  return (
    <>
      {banner === null ? null : <p role="status" className={toneTextClassName("warn")}>{banner}</p>}
      <AnsweringFlow me={props.me} onSave={props.onSave} onSubmit={props.onSubmit}
        initialReviewing={startInReview} />
    </>
  );
}

export default function InterviewClient(): React.ReactElement {
  const { load, start, saveAnswer, complete, reload } = useInterview();
  const [accepted, setAccepted] = useState<Accepted | null>(null);
  const [withdrawn, setWithdrawn] = useState<WithdrawalResult | null>(null);
  if (withdrawn !== null) return <InterviewStatus kind="withdrawn" result={withdrawn} />;
  if (load.kind !== "ready") return entryStatus(load);
  if (load.me.stage === "complete") {
    return (
      <InterviewStatus kind="complete" completedAt={load.me.completedAt}
        copyEmail={load.me.copyEmail} credits={load.me.completionRewardCredits}
        onWithdrawn={setWithdrawn} />
    );
  }
  const me = load.me;
  /** A6: the hook does not reload on a 409 `questions_remaining`, so the client does (SPEC §26). */
  const submitAnswers = async (): Promise<CompleteCall> => {
    const call = await complete();
    if (!call.ok && call.status === 409 && call.code === "questions_remaining") await reload();
    return call;
  };
  const panel = <WithdrawPanel onWithdrawn={setWithdrawn} />;
  if (me.stage === "consent") {
    const notice = me.consent.text;
    if (accepted === null || accepted.consentTextVersion !== notice.version) {
      return (
        <>
          <ConsentStep text={notice} modesOnOffer={me.modesOnOffer}
            renewal={me.consent.accepted !== null && !me.consent.current}
            onAccept={(modes) => setAccepted({ consentTextVersion: notice.version, modes })} />
          {panel}
        </>
      );
    }
    return (
      <>
        <SectorStep options={me.sectors.options} picked={me.sectors.picked} other={me.sectors.other}
          consent={accepted} onStart={(input: StartInput) => start(startBody(input))}
          onBack={() => setAccepted(null)} />
        {panel}
      </>
    );
  }
  return (
    <>
      <AnsweringStage me={me} reload={reload} onSave={saveAnswer} onSubmit={submitAnswers} />
      {panel}
    </>
  );
}
