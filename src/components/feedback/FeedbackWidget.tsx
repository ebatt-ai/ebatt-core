"use client";

/**
 * Client-side wrapper for the feedback widget.
 * Bundles FeedbackProvider + FeedbackButton + lazy-loaded FeedbackPanel.
 * Must be a client component because FeedbackPanel uses dynamic({ ssr: false }).
 *
 * Also nests ProjectContextProvider (EBATT-202). There is deliberately NO
 * Suspense boundary around it (EBATT-534): this component wraps every page, and
 * a boundary here let the root shell stream before any page rendered, so a
 * page's notFound() or redirect() could only be sent as HTTP 200 (#1138). The
 * provider reads the URL in effects rather than with useSearchParams(), so it
 * needs none. Do not add one back: wrap a useSearchParams() consumer in its own.
 */
import dynamic from "next/dynamic";
import { FeedbackProvider, useFeedback } from "./FeedbackProvider";
import { ProjectContextProvider } from "@/contexts/ProjectContextProvider";
import FeedbackButton from "./FeedbackButton";
import InterviewEntryLink from "@/components/interview/InterviewEntryLink";

const FeedbackPanel = dynamic(
  () => import("./FeedbackPanel"),
  { ssr: false },
);

/**
 * A2 (EBATT-723): the link takes props and imports nothing from `src/components/feedback/`
 * (`FeedbackProvider.tsx:8` reaches `src/lib/feedback/`, a banned family), so the `useFeedback()`
 * wiring lives here: a private component inside `FeedbackProvider`, mounted after the panel. It
 * renders nothing while the panel is closed, so an ordinary page view adds no request.
 */
function FeedbackInterviewEntry(): React.ReactElement | null {
  const { isOpen, close } = useFeedback();
  return <InterviewEntryLink isOpen={isOpen} onNavigate={close} />;
}

export default function FeedbackWidget({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <FeedbackProvider>
      <ProjectContextProvider>{children}</ProjectContextProvider>
      <FeedbackButton />
      <FeedbackPanel />
      <FeedbackInterviewEntry />
    </FeedbackProvider>
  );
}
