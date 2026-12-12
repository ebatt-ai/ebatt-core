"use client";

/**
 * EBATT-723 Sprint 7 (SPEC §4.11 as amended by A2; A3, A7): the feedback panel's one entry link.
 * While the panel is open it asks the registration survey's offer once for the signed-in user and
 * renders at most one link: an invitation holder goes to `/interview`, a past answerer to their
 * answers. With the panel closed it renders nothing and makes no request, so an ordinary page view
 * costs nothing (SPEC §2 decision 15, §7).
 *
 * Amendment A2: this component takes props and never reads the feedback context itself, and it never
 * calls GET /api/v1/interviews/me (that route stamps `first_opened_at`). One survey GET per opening
 * is the whole contract; `reason: "invited"` is the only interview signal available here.
 *
 * Claim ↔ effect (A7): a label renders only for the server's own answer — "Open your interview" for
 * `reason === "invited"`, "Your survey answers" for `answered === true`. A refusal (401, a tenant
 * host's `off_home_site`, `withdrawn`, `do_not_recontact`, `no_open_cohort` with no past answer)
 * renders nothing rather than an invented sentence. Runtime imports are the two allow-listed request
 * libraries (interview-ui-architecture.test.ts `RUNTIME_ALLOWED`); the view type is `import type`.
 */
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import Link from "next/link";
import { INTERVIEW_PAGE_PATH, sendInterviewRequest } from "@/lib/interviews/interview-api"; // runtime: allowed (A7)
import { needsSurveyOfferRequest } from "@/lib/interviews/needs-survey-api"; // runtime: allowed (A7)
import type { NeedsSurveyView } from "@/lib/interviews/needs-survey-bodies"; // import type ONLY

/** SPEC §4.11: where the card offers the answered state and the withdraw control. */
export const SURVEY_ANSWERS_PATH = "/tools?survey=answers";
/** SPEC §4.11 copy; PROVISIONAL (A10 item 6). */
export const INTERVIEW_ENTRY_LABEL = "Open your interview";
export const SURVEY_ENTRY_LABEL = "Your survey answers";

export interface InterviewEntryLinkProps {
  isOpen: boolean;
  onNavigate: () => void;
}

interface Entry { href: string; label: string }

/** A2's one call: `invited` → the interview; `answered` → the answers; anything else → no link. */
async function findEntry(): Promise<Entry | null> {
  const survey = await sendInterviewRequest<NeedsSurveyView>(needsSurveyOfferRequest("user"));
  if (!survey.ok) return null;
  if (survey.result.reason === "invited") {
    return { href: INTERVIEW_PAGE_PATH, label: INTERVIEW_ENTRY_LABEL };
  }
  if (survey.result.answered) return { href: SURVEY_ANSWERS_PATH, label: SURVEY_ENTRY_LABEL };
  return null;
}

export default function InterviewEntryLink(props: InterviewEntryLinkProps): ReactElement | null {
  const [entry, setEntry] = useState<Entry | null>(null);
  useEffect(() => {
    if (!props.isOpen) {
      setEntry(null);
      return undefined;
    }
    let live = true;
    void findEntry().then((found) => { if (live) setEntry(found); });
    return () => { live = false; };
  }, [props.isOpen]);
  if (!props.isOpen || entry === null) return null;
  return (
    <Link
      href={entry.href}
      onClick={props.onNavigate}
      data-interview-private
      className="fixed right-14 top-2 z-[60] inline-flex min-h-11 items-center rounded-sm bg-surface px-3 text-sm text-rim underline"
    >
      {entry.label}
    </Link>
  );
}
