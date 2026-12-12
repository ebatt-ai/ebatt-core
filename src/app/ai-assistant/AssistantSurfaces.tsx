"use client";

/**
 * Small presentational surfaces for AiAssistantClient, extracted so that file stays
 * within the 300-line cap (SPEC §4.6 state table; #3090 failure card).
 */
import BatteryAssistant from "@/components/ai/BatteryAssistant";
import type { UiFlag } from "@/lib/flags/ui-flag";

const SIGN_IN_HREF = "/auth/login?returnTo=%2Fai-assistant";

/**
 * The signed-out landing (SPEC §3.4): the unchanged unsaved chat plus the notice
 * that says it is not saved and offers sign-in.
 */
export function AnonymousChat({ ui }: { ui?: UiFlag }): React.ReactElement {
  return (
    <div className="flex flex-col gap-3">
      <div
        data-testid="anonymous-chat-notice"
        className="mx-4 rounded border border-slate-700 px-3 py-2 text-sm text-slate-300"
      >
        This conversation is not saved to your account and cannot be rated.{" "}
        <a href={SIGN_IN_HREF} className="underline">
          Sign in
        </a>
      </div>
      <BatteryAssistant ui={ui} />
    </div>
  );
}

export function Starting({
  label,
  testId = "assistant-starting",
}: {
  label: string;
  testId?: string;
}): React.ReactElement {
  return (
    <div data-testid={testId} className="px-4 py-8 text-sm text-slate-400">
      {label}
    </div>
  );
}

/**
 * The #3090 surface: a `?projectId=` whose activation failed (SPEC §3.3).
 */
export interface ProjectLoadFailureProps {
  /** The provider or page-local activation error, when there is one. */
  error: string | null;
  /** Re-activate the current URL project. */
  onRetry: () => void;
  /** Clear the parameter and open the resume surface. */
  onResume: () => void;
  /** Clear the parameter and return to a saved chat. */
  onNewChat: () => void;
}

export default function ProjectLoadFailure({
  error,
  onRetry,
  onResume,
  onNewChat,
}: ProjectLoadFailureProps): React.ReactElement {
  const buttonClass = "rounded border border-slate-700 px-3 py-1 text-sm text-white";
  return (
    <div data-testid="project-load-failure" className="px-4 py-8 text-sm text-slate-300">
      <p className="font-medium text-white">This project could not be opened.</p>
      {error && <p className="mt-1 text-slate-400">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onRetry} className={buttonClass}>
          Retry
        </button>
        <button type="button" onClick={onResume} className={buttonClass}>
          Resume a project
        </button>
        <button type="button" onClick={onNewChat} className={buttonClass}>
          New chat
        </button>
      </div>
    </div>
  );
}
