"use client";

/**
 * EBATT-716 Sprint 7 (SPEC §3 step 7, §4.7, §5 S6 cases 5-7): the `/tools` waiting prompt. A caller
 * who arrives through the signup magic link lands on `/tools?welcome=true`; this component asks
 * GET /me once, and only when that parameter is exactly `"true"`, then points them back to
 * `/interview` when the server says their interview is not complete.
 *
 * No parameter, a null `useSearchParams()` result, a refusal (401, 404 `invitation_not_found`) or a
 * 200 whose stage is `complete` renders nothing. The prompt shows one sentence and one link: no id,
 * no question text and no count of screens reaches the DOM (A8), and the link is at least 44 px
 * tall (A9). The sentence is PROVISIONAL respondent-facing copy, pinned by its test.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  INTERVIEW_PAGE_PATH, meRequest, sendInterviewRequest,
} from "@/lib/interviews/interview-api"; // runtime: allowed (A3)
import type { RespondentMeView } from "@/lib/interviews/respondent-state"; // import type ONLY
import { buttonClassName } from "@/components/ui/control-classes";

/**
 * EBATT-832 (#2643): raised card, rim left accent and rim glow. Tokens only; no motion.
 *
 * The glow uses an arbitrary shadow, `0 0 14px var(--rim-soft)`, instead of `shadow-rim`: that
 * class name is emitted twice — as the `boxShadow.rim` geometry (`0 0 14px var(--rim-soft)`) and
 * as the `colors.rim` shadow colour (`--rim`) — and the colour utility wins. `Plate.tsx` and
 * `CosmicHeader.tsx` still carry that `shadow-rim` collision; the notice is fixed on its own.
 */
const NOTICE_CLASS =
  "mb-8 max-w-4xl mx-auto rounded-sm border border-rim-hair border-l-2 border-l-rim" +
  " bg-surface-raised p-6 shadow-[0_0_14px_var(--rim-soft)]";
const INVITATION_SENTENCE = "You have an interview invitation from eBatt Limited.";
const OPEN_LABEL = "Open your interview";

export default function InterviewWaitingPrompt(): React.ReactElement | null {
  const params = useSearchParams();
  const welcome = params?.get("welcome") === "true";
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!welcome) return undefined;
    let live = true;
    void sendInterviewRequest<RespondentMeView>(meRequest()).then((call) => {
      if (live) setShow(call.ok && call.result.stage !== "complete");
    });
    return () => {
      live = false;
    };
  }, [welcome]);

  if (!show) return null;
  return (
    <section data-waiting-prompt className={NOTICE_CLASS}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-base text-ink-bright">{INVITATION_SENTENCE}</p>
        <Link href={INTERVIEW_PAGE_PATH} className={buttonClassName({ variant: "primary" })}>
          {OPEN_LABEL}
        </Link>
      </div>
    </section>
  );
}
