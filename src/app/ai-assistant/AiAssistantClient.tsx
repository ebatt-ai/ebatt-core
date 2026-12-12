"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { UiFlag } from "@/lib/flags/ui-flag";
import BatteryAssistant from "@/components/ai/BatteryAssistant";
import ResumeSurface from "@/components/ai/ResumeSurface";
import ProjectLoadFailure, { AnonymousChat, Starting } from "@/app/ai-assistant/AssistantSurfaces";
import { WorkflowProgressBar } from "@/components/workflow/WorkflowProgressBar";
import { ProjectCtx } from "@/contexts/ProjectContextProvider";
import { useAuthCheck, type AuthCheckState } from "@/hooks/useAuthCheck";
import { ensureChatProject } from "@/lib/ai/ensure-chat-project";

interface AiAssistantClientProps {
  ui?: UiFlag;
  /** EBATT-683: the Site's assistant heading, resolved server-side by page.tsx. */
  heading: string;
  /**
   * EBATT-864: page.tsx seeds `"unauthenticated"` when the request has no session
   * cookie, so the first HTML is the anonymous chat shell (disclosure + empty-chat
   * intro/Kicker). Undefined when a cookie is present: "loading" gates as before.
   */
  initialAuthState?: AuthCheckState;
}

/** Let the provider's stored-id hydrate win before the page creates a draft. */
const PROJECT_RESOLVE_GRACE_MS = 50;

type EnsureState = "idle" | "creating" | "activating" | "error";
type View = "chat" | "resume";

export default function AiAssistantClient({ ui, heading, initialAuthState }: AiAssistantClientProps): React.ReactElement {
  const searchParams = useSearchParams();
  const workflowId = searchParams.get("workflow");
  const projectIdParam = searchParams.get("projectId");
  const router = useRouter();
  const { state: authState } = useAuthCheck();
  // A server-seeded anonymous state replaces the hook's initial "loading" so a
  // no-cookie request paints the chat shell; any other value passes through.
  const resolvedAuthState: AuthCheckState =
    authState === "loading" && initialAuthState ? initialAuthState : authState;
  const ctx = useContext(ProjectCtx);
  const project = ctx?.project ?? null;
  const status = ctx?.status ?? null;

  const [view, setView] = useState<View>("chat");
  const [settled, setSettled] = useState(false);
  const [ensureState, setEnsureState] = useState<EnsureState>("idle");
  const [ensureError, setEnsureError] = useState<string | null>(null);
  const ensureSeq = useRef(0);
  // Page-local capture of a rejected activate(). The provider sets status "loading"
  // before its fetch and never clears it when that fetch throws, so a network failure
  // leaves status stuck on "loading". Keyed by the parameter id so a stale rejection
  // from a previous URL cannot fail the current one.
  const [urlActivateError, setUrlActivateError] = useState<{
    param: string;
    message: string;
  } | null>(null);
  const [urlActivateAttempted, setUrlActivateAttempted] = useState<string | null>(null);
  // A page-initiated activate() that rejects leaves the provider status stuck on
  // "loading" (apiFetch has no catch around fetch/res.text(), so the thrown request
  // never reaches the provider's error branch). This flag records that the stuck
  // loading came from our own failed activate, so "loading" can be treated as settled
  // in the URL-activation guard and in needsDraft. Cleared as soon as the provider
  // reports a real outcome (ready or error).
  const [activateStalled, setActivateStalled] = useState(false);

  // Page-initiated activate for a URL parameter: record the attempt (so a repeat render
  // for the same parameter does not re-activate) and capture a rejection keyed to the
  // parameter, since a rejected activate leaves the provider stuck on "loading".
  const attemptUrlActivate = useCallback(
    (id: string): void => {
      setUrlActivateAttempted(id);
      setUrlActivateError(null);
      ctx?.activate(id)?.catch((err: unknown) => {
        setActivateStalled(true);
        setUrlActivateError({
          param: id,
          message: err instanceof Error ? err.message : "Could not open this project.",
        });
      });
    },
    [ctx],
  );

  // Settle after the provider's stored-id hydrate (or as soon as it leaves idle),
  // so this page never creates a draft while the provider is still resolving.
  useEffect(() => {
    if (settled) return;
    if (status !== "idle") {
      setSettled(true);
      return;
    }
    const t = setTimeout(() => setSettled(true), PROJECT_RESOLVE_GRACE_MS);
    return () => clearTimeout(t);
  }, [status, settled]);

  // A real provider outcome means any stall from a rejected activate is over.
  useEffect(() => {
    if (status === "ready" || status === "error") setActivateStalled(false);
  }, [status]);

  // Invalidate an in-flight ensure when the page unmounts (no stale activate).
  useEffect(
    () => () => {
      ensureSeq.current += 1;
    },
    [],
  );

  // A Resume-card click is a same-route query change that keeps the provider
  // mounted, so its mount hydrate will not run again. Activate the named project
  // when the page has not attempted it yet. Idempotent: the provider's own activateSeq
  // makes the latest call win, and on first load the provider's mount effect sees
  // activateSeq > 0 and skips the duplicate.
  useEffect(() => {
    if (!projectIdParam) {
      // A navigation back to the chat clears the parameter; forget the previous
      // attempt so a later Resume card for the same project re-activates it instead
      // of replaying its stale failure.
      setUrlActivateAttempted(null);
      setUrlActivateError(null);
      return;
    }
    if (project?.id === projectIdParam) return;
    // Already attempted this parameter and the provider has not shown it ready: it is
    // either in flight or the attempt stalled/errored. Retry re-activates directly; a
    // different parameter (a Resume-card click) passes this guard even while the
    // provider still reports the previous project's error.
    if (urlActivateAttempted === projectIdParam) return;
    // A real in-flight load of this parameter must not be raced.
    if (status === "loading" && !activateStalled) return;
    attemptUrlActivate(projectIdParam);
  }, [
    projectIdParam,
    project?.id,
    status,
    activateStalled,
    urlActivateAttempted,
    attemptUrlActivate,
  ]);

  const urlActivateErrorMessage =
    urlActivateError && urlActivateError.param === projectIdParam ? urlActivateError.message : null;
  const urlReady = Boolean(projectIdParam) && project?.id === projectIdParam;
  const urlFailed =
    Boolean(projectIdParam) &&
    !urlReady &&
    // Only a parameter the page actually attempted can be failed; a new parameter must
    // not flash the previous project's error before its own activation runs.
    urlActivateAttempted === projectIdParam &&
    (status === "error" ||
      urlActivateErrorMessage !== null ||
      status === "ready");
  const urlLoading = Boolean(projectIdParam) && !urlReady && !urlFailed;
  const noUrlNoProject = !projectIdParam && !project;
  const isAuthed = resolvedAuthState === "authenticated";
  const needsDraft =
    isAuthed &&
    view === "chat" &&
    noUrlNoProject &&
    settled &&
    (activateStalled || status === "idle" || status === "ready" || status === "error");

  // Ensure a draft project in the acting organisation before the chat mounts.
  useEffect(() => {
    if (!needsDraft || ensureState !== "idle") return;
    const seq = ++ensureSeq.current;
    setEnsureState("creating");
    setEnsureError(null);
    ensureChatProject()
      .then(async (created) => {
        if (seq !== ensureSeq.current) return;
        if (!created) {
          setEnsureState("error");
          setEnsureError("You are not signed in. Sign in to save this chat.");
          return;
        }
        setEnsureState("activating");
        await ctx?.activate(created.id);
      })
      .catch((err: unknown) => {
        if (seq !== ensureSeq.current) return;
        // A rejected draft activate leaves status stuck on "loading"; mark the stall so
        // needsDraft still authorises a Retry (and the Resume card can activate a URL).
        setActivateStalled(true);
        setEnsureState("error");
        setEnsureError(err instanceof Error ? err.message : "Could not start a saved chat.");
      });
  }, [needsDraft, ensureState, ctx]);

  // Watch the provider while the draft activation is in flight: a default the
  // acting org cannot open lands here, after activate() has begun.
  useEffect(() => {
    if (ensureState !== "activating") return;
    if (status === "error") {
      setEnsureState("error");
      setEnsureError(ctx?.error ?? "Could not open the project for this chat.");
      return;
    }
    if (project) setEnsureState("idle");
  }, [ensureState, status, project, ctx?.error]);

  let content: React.ReactElement;
  if (resolvedAuthState === "loading") {
    content = <Starting label="Starting the assistant…" />;
  } else if (projectIdParam && urlFailed) {
    content = (
      <ProjectLoadFailure
        error={ctx?.error ?? urlActivateErrorMessage}
        onRetry={() => {
          if (projectIdParam) attemptUrlActivate(projectIdParam);
        }}
        onResume={() => {
          setView("resume");
          router.replace("/ai-assistant");
        }}
        onNewChat={() => {
          setView("chat");
          router.replace("/ai-assistant");
        }}
      />
    );
  } else if (projectIdParam && urlLoading) {
    content = <Starting testId="assistant-project-loading" label="Loading the project…" />;
  } else if (projectIdParam && urlReady) {
    content = <BatteryAssistant ui={ui} />;
  } else if (isAuthed && view === "resume") {
    content = <ResumeSurface />;
  } else if (isAuthed && project) {
    content = <BatteryAssistant ui={ui} />;
  } else if (isAuthed && ensureState === "error") {
    content = (
      <div data-testid="assistant-save-error" className="px-4 py-8 text-sm text-slate-300">
        <p className="font-medium text-white">We could not start a saved chat.</p>
        {ensureError && <p className="mt-1 text-slate-400">{ensureError}</p>}
        <button
          type="button"
          onClick={() => {
            setEnsureState("idle");
            setEnsureError(null);
          }}
          className="mt-4 rounded border border-slate-700 px-3 py-1 text-sm text-white"
        >
          Retry
        </button>
      </div>
    );
  } else if (isAuthed) {
    content = <Starting label="Preparing your saved chat…" />;
  } else {
    content = <AnonymousChat ui={ui} />;
  }

  return (
    <div className="flex flex-1 flex-col bg-slate-950">
      {/* Workflow progress bar (EBATT-051 Sprint 6) */}
      {workflowId && <WorkflowProgressBar workflowId={workflowId} />}

      <div className="mx-auto w-full max-w-4xl flex-1 flex flex-col">
        <div className="border-b border-slate-800 px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-white">{heading}</h1>
              <p className="mt-1 text-sm text-slate-400">
                Ask questions about battery specifications, compare models, or run sizing calculations.
              </p>
            </div>
            {isAuthed &&
              !projectIdParam &&
              (view === "chat" ? (
                <button
                  type="button"
                  data-testid="resume-projects-toggle"
                  onClick={() => setView("resume")}
                  className="shrink-0 rounded border border-slate-700 px-3 py-1 text-sm text-white"
                >
                  Resume a project
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="new-chat-toggle"
                  onClick={() => setView("chat")}
                  className="shrink-0 rounded border border-slate-700 px-3 py-1 text-sm text-white"
                >
                  New chat
                </button>
              ))}
          </div>
        </div>
        <div className="flex-1" style={{ minHeight: "60vh" }}>
          {content}
        </div>
      </div>
    </div>
  );
}
