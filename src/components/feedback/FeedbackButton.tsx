"use client";

/**
 * Floating "Report a Bug" button fixed to bottom-right corner.
 * Opens the feedback slide-out panel via FeedbackContext.
 */
import { usePathname } from "next/navigation";
import { useFeedback } from "./FeedbackProvider";

/** The interview pages hide the button: the panel files a GitHub issue carrying the reporter's
 *  email (src/lib/feedback/github-client.ts:30) and a screenshot, and an answer must not land there. */
const HIDDEN_PATHS = ["/interview", "/admin-interviews"] as const;

export function isFeedbackHiddenPath(pathname: string | null): boolean {
  return pathname !== null && HIDDEN_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export default function FeedbackButton(): React.ReactElement {
  const { open, isOpen } = useFeedback();
  const pathname = usePathname();

  if (isOpen || isFeedbackHiddenPath(pathname)) return <></>;

  return (
    <button
      onClick={() => open()}
      className="fixed bottom-6 right-6 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg transition-all hover:bg-blue-500 hover:scale-105 active:scale-95"
      aria-label="Report a bug or suggest a feature"
      title="Report a bug or suggest a feature"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
      >
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    </button>
  );
}
