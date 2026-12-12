"use client";

/**
 * EBATT-970: the issue success view, moved verbatim out of FeedbackPanel. The F08 branch order is
 * preserved: publicRef > number > plain. PublicNoticeSuccess is imported, never copied, so its
 * sentences cannot drift from PublicNoticeParts.
 */
import type { FeedbackType } from "@/lib/feedback/schemas";
import { PublicNoticeSuccess } from "./PublicNoticeParts";

export interface FeedbackIssueSuccessProps {
  type: FeedbackType;
  issueNumber: number | null;
  publicRef?: string | null;
  listed?: boolean;
  onReset: () => void;
}

export function FeedbackIssueSuccess({
  type,
  issueNumber,
  publicRef = null,
  listed = false,
  onReset,
}: FeedbackIssueSuccessProps): React.ReactElement {
  return (
    <div className="flex flex-col items-center gap-4 py-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-500/20">
        <svg className="h-6 w-6 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
        </svg>
      </div>
      {publicRef !== null ? (
        <PublicNoticeSuccess publicRef={publicRef} listed={listed} />
      ) : issueNumber !== null ? (
        <p className="text-lg font-medium text-white">
          Thank you. Your reference is #{issueNumber}.
        </p>
      ) : (
        <>
          <div className="text-lg font-medium text-white">Thank you!</div>
          <p className="text-sm text-slate-400">
            Your {type === "bug" ? "bug report" : "suggestion"} has been submitted.
          </p>
        </>
      )}
      <button
        type="button"
        onClick={onReset}
        className="mt-2 rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800 transition-colors"
      >
        Submit another
      </button>
    </div>
  );
}
