"use client";
/**
 * The console's "Record an interview" section (EBATT-731 Sprint 5, spec §3, §4.5, amendments A1, A2,
 * A6-A8). Eligibility is decided once, from the first non-null cohort the console passes, and the
 * panel stays mounted afterwards, so a refused list re-read or a closed cohort never discards typed
 * drafts (A1). The panel reads the guide's set and the consent notice (useLiveEntrySources), keeps the
 * drafts and sends the POST through useLiveEntrySubmit, which says "Recorded" only after a 201 (A6).
 * Typed values live in component state only; nothing here logs. All copy is PROVISIONAL (A13).
 */
import { useEffect, useState } from "react";
import type { InterviewCohort } from "@/lib/interviews/types";
import { liveEntryLocalDate, type LiveEntryGuideId } from "@/lib/interviews/operator-api";
import { INTERVIEW_GUIDE_IDS, INTERVIEW_REGISTRATION_GUIDE_ID } from "@/lib/interviews/vocab";
import { buttonClassName, fieldClassName, toneTextClassName } from "@/components/ui/control-classes";
import LiveEntryAnswers from "./LiveEntryAnswers";
import LiveEntryRespondent from "./LiveEntryRespondent";
import { useLiveEntrySources, type LiveEntrySources } from "./useLiveEntrySources";
import { useLiveEntryDrafts, useLiveEntrySubmit, type LiveEntryDrafts } from "./useLiveEntrySubmit";

const LIVE_ENTRY_GUIDES: readonly LiveEntryGuideId[] = INTERVIEW_GUIDE_IDS.filter(
  (id): id is LiveEntryGuideId => id !== INTERVIEW_REGISTRATION_GUIDE_ID,
);
/** Spec §3 step 3. */
export const LIVE_ENTRY_INELIGIBLE_TEXT = "Live entry records into an open invited cohort. Select one.";
/** A1: no cohort-change guard exists (ConsoleClient sets the selection directly), so this always shows. */
export const LIVE_ENTRY_SCREEN_ONLY_TEXT = "Typed answers live only on this screen; "
  + "opening another cohort or reloading the page discards them.";
/** A1: the latched cohort is gone from the list (a refused re-read sets the list to null). */
export const LIVE_ENTRY_LIST_LOST_TEXT =
  "The cohort list could not be re-read; your typed answers are kept on this screen.";
/** A1: the latched cohort is now closed. */
export const LIVE_ENTRY_CLOSED_TEXT =
  "This cohort is now closed, so the server will refuse this entry; your typed answers are kept.";
/** A1: a guide change with typed answers asks first. */
export const LIVE_ENTRY_DISCARD_PROMPT = "Discard unsaved changes?";
/** A8: shown only while the bank read is outstanding and nothing is refused. */
export const LIVE_ENTRY_READING_TEXT = "Reading the question set…";

export interface LiveEntryFormProps {
  /** The selected cohort from the console's list, or null while the list has not returned it. */
  cohort: InterviewCohort | null;
}

/** The guide picker's first value: the cohort's guide when it is a bank guide, else A1. */
function initialGuide(cohort: InterviewCohort): LiveEntryGuideId {
  return LIVE_ENTRY_GUIDES.find((id) => id === cohort.guideId) ?? "A1";
}

/** A1: the warning above kept drafts once the latched cohort is gone from the list or closed. */
function cohortWarning(current: InterviewCohort | null): string | null {
  if (current === null) return LIVE_ENTRY_LIST_LOST_TEXT;
  return current.status === "open" ? null : LIVE_ENTRY_CLOSED_TEXT;
}

interface LiveEntryBodyProps {
  sources: LiveEntrySources;
  drafts: LiveEntryDrafts;
  busy: boolean;
  today: string;
}

/** A8: the read refusal, the reading placeholder, or both fieldsets once both reads returned. */
function LiveEntryBody({ sources, drafts, busy, today }: LiveEntryBodyProps): React.ReactElement | null {
  if (sources.error !== null) {
    return (
      <p role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>
        {sources.error}
      </p>
    );
  }
  if (sources.bank === null) {
    return <p className={`text-sm ${toneTextClassName("muted")}`}>{LIVE_ENTRY_READING_TEXT}</p>;
  }
  if (sources.consentText === null) return null;
  return (
    <>
      <LiveEntryRespondent
        value={drafts.respondent}
        onChange={drafts.setRespondent}
        disabled={busy}
        today={today}
        consentText={sources.consentText}
      />
      <LiveEntryAnswers
        questions={sources.bank.questions}
        value={drafts.answers}
        onChange={(id, next) => drafts.setAnswers((all) => ({ ...all, [id]: next }))}
        disabled={busy}
      />
    </>
  );
}

interface LiveEntryPanelProps {
  /** The cohort eligibility was decided from (A1). */
  cohort: InterviewCohort;
  /** The same cohort as the console's list shows it now; null when the list is gone. */
  current: InterviewCohort | null;
}

/** The open invited cohort's form: guide, the two fieldsets, the outcome and the submit button. */
function LiveEntryPanel({ cohort, current }: LiveEntryPanelProps): React.ReactElement {
  const [guideId, setGuideId] = useState<LiveEntryGuideId>(() => initialGuide(cohort));
  const sources = useLiveEntrySources(cohort.id, guideId);
  const drafts = useLiveEntryDrafts(sources.consentText?.version ?? null);
  const today = liveEntryLocalDate(new Date());
  const { busy, error, recorded, submit } = useLiveEntrySubmit({
    cohortId: cohort.id,
    guideId,
    today,
    sources,
    drafts,
  });
  const ready = sources.bank !== null && sources.consentText !== null;
  const warning = cohortWarning(current);

  /** A1: a guide change with typed answers asks first; the answer drafts belong to one guide. */
  function changeGuide(next: LiveEntryGuideId): void {
    if (Object.keys(drafts.answers).length > 0 && !window.confirm(LIVE_ENTRY_DISCARD_PROMPT)) return;
    drafts.setAnswers({});
    setGuideId(next);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3">
      <p className={`text-sm ${toneTextClassName("muted")}`}>{LIVE_ENTRY_SCREEN_ONLY_TEXT}</p>
      {warning === null ? null : <p className={`text-sm ${toneTextClassName("warn")}`}>{warning}</p>}
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Guide{" "}
        <select
          className={fieldClassName()}
          value={guideId}
          disabled={busy}
          onChange={(event) => changeGuide(event.target.value as LiveEntryGuideId)}
        >
          {LIVE_ENTRY_GUIDES.map((id) => (
            <option key={id} value={id}>{id}</option>
          ))}
        </select>
      </label>
      <LiveEntryBody sources={sources} drafts={drafts} busy={busy} today={today} />
      {error === null ? null : (
        <p role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>
          {error}
        </p>
      )}
      {recorded === null ? null : <p role="status" className={`text-sm ${toneTextClassName("ok")}`}>{recorded}</p>}
      <button
        type="submit"
        className={buttonClassName({ variant: "primary" })}
        disabled={busy || !ready || !drafts.respondent.attested}
      >
        Record interview
      </button>
    </form>
  );
}

/** A1: eligibility is decided from the first non-null cohort; the panel is kept afterwards. */
export default function LiveEntryForm({ cohort }: LiveEntryFormProps): React.ReactElement {
  const [first, setFirst] = useState<InterviewCohort | null>(cohort);
  useEffect(() => {
    if (first === null && cohort !== null) setFirst(cohort);
  }, [first, cohort]);
  const eligible = first !== null && first.kind === "invited" && first.status === "open";
  return (
    <section aria-labelledby="live-entry-heading" className="space-y-3 rounded-sm border border-rim-hair bg-surface-raised p-4">
      <h2 id="live-entry-heading" className="text-lg font-semibold">Record an interview</h2>
      {eligible && first !== null ? (
        <LiveEntryPanel cohort={first} current={cohort} />
      ) : (
        <p className="text-sm">{LIVE_ENTRY_INELIGIBLE_TEXT}</p>
      )}
    </section>
  );
}
