"use client";

/**
 * EBATT-970: the signed-out amber block, moved verbatim out of FeedbackPanel. No props; the panel
 * renders it inside PanelShell when the auth check fails.
 */
import Link from "next/link";

export default function FeedbackSignInPrompt(): React.ReactElement {
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-5 text-center">
      <div className="mb-2 text-base font-medium text-amber-200">Sign in to submit feedback</div>
      <p className="mb-4 text-sm text-amber-200/70">
        Create a free account to report bugs or suggest features.
      </p>
      <div className="flex items-center justify-center gap-3">
        <Link
          href="/auth/signup"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 transition-colors"
        >
          Create Free Account
        </Link>
        <Link
          href="/auth/login"
          className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800 transition-colors"
        >
          Log in
        </Link>
      </div>
    </div>
  );
}
