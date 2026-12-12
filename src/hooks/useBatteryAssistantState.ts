"use client";

/**
 * useBatteryAssistantState — EBATT-COSMIC-005 Sprint 0.5.
 *
 * Owns all chat-state management extracted from BatteryAssistant.tsx so that
 * both LegacyBatteryAssistant and CosmicBatteryAssistant (Sprint 1) consume a
 * single source of truth, eliminating the shadow-file divergence anti-pattern.
 *
 * Owned concerns:
 *   - Auth detection (3-state loading/anon/authed)
 *   - Project context (transport wiring + primaryConversationId bootstrap)
 *   - useChat initialisation (same options as pre-extraction)
 *   - useChatDraft persistence (setDraft/restoreDraft/clearDraft, EBATT-216)
 *   - ChatActionProvider value construction (EBATT-216)
 *   - Error clear handler (setMessages([]) + clearDraft())
 *   - Stream performance instrumentation (refs, no state)
 *   - ?clear=1 searchParam handler
 *
 * NOT owned:
 *   - Composer input text (UI)
 *   - isSignupGateOpen boolean (UI; caller passes onOpenSignupGate callback)
 *   - dismissedErrorMessage (UI)
 *   - messagesEndRef / textareaRef (UI)
 *   - Auto-scroll effect (UI)
 */

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { useChat, type UIMessage } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useProjectContext } from "@/hooks/useProjectContext";
import { setDraft, restoreDraft, clearDraft } from "@/hooks/useChatDraft";
import { useActiveThread } from "@/hooks/useActiveThread";
import { useThreadFoundAtMount } from "@/hooks/useThreadFoundAtMount";
import { useIntentOpener } from "@/hooks/useIntentOpener";
import type { StarterPrompt } from "@/lib/ai/intents";
import type { ChatActionContextType } from "@/components/ai/ChatActionContext";
import type { AiThreadRow, AiThreadCheckpointRow } from "@/lib/ai/chat-store";
import {
  readServerMessageId,
  withoutServerMessageId,
} from "@/lib/ai/assistant-message-metadata";
import { isUnansweredRehydratedTail } from "@/lib/ai/unanswered-turn";

type AuthState = "loading" | "anon" | "authed";

/**
 * EBATT-926 §4.7: drop the last assistant message's persisted id so a stopped or
 * failed reply shows no thumb. Returns `prev` by identity when the last message is
 * not an assistant carrying an id, so the `setMessages` updater cannot loop.
 */
function stripLastAssistantServerId(messages: UIMessage[]): UIMessage[] {
  const last = messages[messages.length - 1];
  if (!last || readServerMessageId(last) === null) return messages;
  return [...messages.slice(0, -1), withoutServerMessageId(last)];
}

/**
 * EBATT-221 Sprint 4 — resume-on-mount state surfaced to BOTH chat variants so
 * the Resume banner renders from one source. `thread` is non-null only when
 * there is a prior conversation worth resuming and the banner is not dismissed.
 */
export interface ResumeState {
  thread: AiThreadRow | null;
  checkpoint: AiThreadCheckpointRow | null;
  /** Unix-epoch SECONDS (D1 integer seconds — plan R6). */
  lastMessageAt: number | null;
  /** EBATT-972: user+assistant turns currently rehydrated (banner "shown"). */
  shownTurns: number;
  /** EBATT-972: user+assistant turns after the checkpoint (banner total). */
  conversationTurns: number;
  /** EBATT-972: older raw rows exist, so View prior turns can load one page. */
  hasOlder: boolean;
  /** EBATT-972: one older page is in flight. */
  isLoadingOlder: boolean;
  /** EBATT-972 amendment A5: a failed older-page load, never an initial-fetch error. */
  olderError: string | null;
  /** EBATT-972: load the page before the oldest loaded row; true when one arrived. */
  loadOlder: () => Promise<boolean>;
  /** Collapse the banner without altering the conversation (Continue action). */
  onContinue: () => void;
  /** Archive the active thread, clear the chat, hide the banner (Start fresh). */
  startFresh: () => Promise<void>;
}

export interface BatteryAssistantState {
  // From useChat
  messages: UIMessage[];
  sendMessage: ReturnType<typeof useChat>["sendMessage"];
  status: ReturnType<typeof useChat>["status"];
  error: ReturnType<typeof useChat>["error"];
  stop: ReturnType<typeof useChat>["stop"];
  setMessages: ReturnType<typeof useChat>["setMessages"];

  // Auth + project
  authState: AuthState;
  project: ReturnType<typeof useProjectContext>["project"];

  // EBATT-268 Sprint 4 — the active `ai_threads.id` (the id the export endpoint
  // keys on). Null until the active-thread fetch resolves. NOTE: this is NOT
  // `project.primaryConversationId`, which is a decoupled legacy marker.
  threadId: string | null;

  // EBATT-221 Sprint 4 — resume-on-mount banner state (shared by both variants)
  resume: ResumeState;

  // EBATT-222 Sprint 2 — synthetic intent opener (FR-wiz-1/2). Non-null only on
  // a fresh `?intent=` landing (authed, no prior thread, empty chat). Both
  // variants render <IntentLandingMessage> when this is set; null otherwise.
  intentOpener: StarterPrompt | null;

  // ChatActionProvider value (caller wraps <ChatActionProvider value={chatActionValue}>)
  chatActionValue: ChatActionContextType;

  // Core error-clear handler (setMessages([]) + clearDraft())
  // Caller wraps to also set dismissedErrorMessage if needed.
  handleClearAndRetry: () => void;
  // EBATT-789 (A3): the rehydrated thread ends on a user turn with no stored reply; Retry resends it.
  unansweredTurn: boolean;
  retryUnanswered: () => void;
}

/**
 * @param onOpenSignupGate - Called when requestSignupGate fires. The hook
 *   calls setDraft(messages) first (synchronous draft sync), then invokes this
 *   callback so the caller can flip its isSignupGateOpen boolean.
 *   Stored via ref internally, so identity changes on the caller side do NOT
 *   cause unnecessary re-renders or dep array churn in the hook.
 */
export function useBatteryAssistantState(
  onOpenSignupGate?: () => void,
): BatteryAssistantState {
  // --- 1. Auth detection (3-state UI differentiation; backend enforces rate-limits) ---
  const [authState, setAuthState] = useState<AuthState>("loading");
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/check", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setAuthState("anon");
          return;
        }
        const data = (await res.json().catch(() => null)) as { authenticated?: boolean } | null;
        setAuthState(data?.authenticated ? "authed" : "anon");
      })
      .catch(() => {
        if (!cancelled) setAuthState("anon");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // --- 2. Project context ---
  const { project, patchContext } = useProjectContext();
  const searchParams = useSearchParams();

  // Thread the active projectId into every chat request without recreating the
  // transport. The transport is memoised once per mount; a ref is the stable
  // bridge between React state and the SDK's request-prep callback.
  const projectIdRef = useRef<string | null>(project?.id ?? null);
  useEffect(() => {
    projectIdRef.current = project?.id ?? null;
  }, [project]);

  // EBATT-222 Sprint 2 (FR-wiz-2): intent transport. The starter-prompt
  // addendum + auto-invoke-tool hint ride on the request body, read at
  // call-time from refs so the transport memo stays stable (deps []) — same
  // pattern as projectIdRef (plan F3). Both are populated only on a fresh
  // intent landing and nulled after the first real user turn (FR-wiz-3); the
  // server already honours them on the first turn only, but the client stops
  // sending them so an edge-case re-injection cannot occur.
  const intentAddendumRef = useRef<string | null>(null);
  const autoInvokeToolRef = useRef<string | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/v1/ai/chat",
        credentials: "same-origin",
        prepareSendMessagesRequest: ({ messages }) => ({
          body: {
            messages,
            projectId: projectIdRef.current,
            // Field names MUST match the Sprint-1 server contract
            // (chat/route.ts §5a). Spread only while non-null so anonymous /
            // resume / post-first-turn requests carry neither key.
            ...(intentAddendumRef.current
              ? { intentSystemAddendum: intentAddendumRef.current }
              : {}),
            ...(autoInvokeToolRef.current
              ? { autoInvokeTool: autoInvokeToolRef.current }
              : {}),
          },
        }),
      }),
    [],
  );

  // Bootstrap primaryConversationId on first activation (idempotent).
  useEffect(() => {
    if (!project || project.primaryConversationId) return;
    const convoId = `conv-${crypto.randomUUID().slice(0, 8)}`;
    void patchContext({ primaryConversationId: convoId });
  }, [project, patchContext]);

  // --- 3. useChat ---
  const { messages, sendMessage, status, error, stop, setMessages, regenerate } = useChat({
    transport,
    experimental_throttle: 50,
    onError: (err) => {
      if (
        err.message?.includes("tool_use_id") ||
        err.message?.includes("tool_result")
      ) {
        setMessages([]);
      }
    },
  });

  // Clear messages when navigated with ?clear=1 (from error boundary).
  useEffect(() => {
    if (searchParams.get("clear") === "1") {
      setMessages([]);
      window.history.replaceState({}, "", "/ai-assistant");
    }
  }, [searchParams, setMessages]);

  // EBATT-926 §4.7: the stop path strips the streaming reply's persisted id, so a
  // stopped partial answer cannot be voted on. The SDK's finish event can re-apply
  // stream metadata, so the strip runs again when the status settles at `ready`.
  const stopSettledRef = useRef(false);
  const stopWithoutThumb = useCallback(async (): Promise<void> => {
    stopSettledRef.current = true;
    setMessages((prev) => stripLastAssistantServerId(prev));
    await stop();
  }, [setMessages, stop]);

  useEffect(() => {
    if (status === "error") {
      // SPEC §4.7: a failed turn leaves no thumb. This also strips a prior
      // completed reply whose id survived a later request failing before its own
      // assistant row existed (Sprint 1 correction 9 — see the builder handoff).
      setMessages((prev) => stripLastAssistantServerId(prev));
      return;
    }
    if (status === "ready" && stopSettledRef.current) {
      stopSettledRef.current = false;
      setMessages((prev) => stripLastAssistantServerId(prev));
    }
  }, [status, setMessages]);

  // --- 4. useChatDraft persistence (EBATT-216) ---

  // Restore draft once when authState transitions to 'authed'. The ref guards
  // against StrictMode double-mount so restoreDraft() runs exactly once.
  const draftRestoredRef = useRef(false);
  useEffect(() => {
    if (authState !== "authed" || draftRestoredRef.current) return;
    draftRestoredRef.current = true;
    const draft = restoreDraft();
    if (draft && draft.length > 0) {
      setMessages(draft);
    }
    clearDraft();
  }, [authState, setMessages]);

  // Auto-persist anon conversation so sign-up survives a full navigation
  // round-trip. Authed users never write to the draft store.
  useEffect(() => {
    if (authState !== "anon") return;
    if (messages.length === 0) return;
    setDraft(messages);
  }, [authState, messages]);

  // --- 4b. EBATT-221 Sprint 4: rehydrate-on-mount + Resume banner state ---

  // Fetch the active thread only for authed users with an active project. Anon/
  // loading fire no request (the hook returns the empty shape) — plan §2.5.
  const activeThread = useActiveThread({
    projectId: project?.id ?? null,
    enabled: authState === "authed",
  });

  // CRITICAL (plan R1): this SDK's useChat has NO `initialMessages` prop, only
  // `setMessages`. Rehydrate exactly ONCE after the fetch resolves, gated so it
  // cannot clobber an in-progress chat, a restored draft, or double-apply under
  // React Strict Mode (fallback F1: hasRehydratedRef + status + length guards).
  const hasRehydratedRef = useRef(false);
  useEffect(() => {
    if (hasRehydratedRef.current) return;
    if (authState !== "authed") return;
    if (status !== "ready") return; // don't fight a streaming/submitting turn
    if (activeThread.isLoading) return; // wait for the fetch to settle
    if (!activeThread.thread || activeThread.messages.length === 0) return;
    if (messages.length !== 0) return; // local chat already has content
    hasRehydratedRef.current = true;
    setMessages(activeThread.messages);
  }, [
    authState,
    status,
    activeThread.isLoading,
    activeThread.thread,
    activeThread.messages,
    messages.length,
    setMessages,
  ]);

  // EBATT-268 Sprint 4 — surface a freshly-created thread's id. `activeThread`
  // is fetched once at mount, before the server creates the thread row on the
  // first turn, so `activeThread.thread` is null until refreshed. Fire ONE
  // refresh() once a conversation exists but the client hasn't yet seen its
  // thread row, so `threadId` materializes and the export button can appear.
  const didRefreshThreadRef = useRef(false);
  useEffect(() => {
    if (didRefreshThreadRef.current) return;
    if (status !== "ready") return;
    if (activeThread.isLoading) return;
    if (activeThread.thread) return;
    if (messages.length === 0) return;
    didRefreshThreadRef.current = true;
    activeThread.refresh();
  }, [status, messages.length, activeThread]);

  // Banner-dismiss state (Continue). `startFresh` archives the prior thread,
  // clears the chat, and suppresses the banner (the server's fresh active thread
  // has zero turns, so it is non-resumable anyway).
  const [resumeDismissed, setResumeDismissed] = useState(false);
  const onContinueResume = useCallback(() => setResumeDismissed(true), []);
  const startFresh = useCallback(async () => {
    await activeThread.archive();
    setMessages([]);
    hasRehydratedRef.current = true; // never re-rehydrate the archived thread
    setResumeDismissed(true);
  }, [activeThread, setMessages]);

  // A thread is "resumable" only when it was already there at mount and carries
  // prior turns. After Start fresh (or for anon / no prior thread) this
  // collapses to null → banner unmounts. EBATT-957 (#3191).
  const threadFoundAtMount = useThreadFoundAtMount({
    projectId: project?.id ?? null,
    isLoading: activeThread.isLoading,
    thread: activeThread.thread,
  });
  const hasResumable =
    threadFoundAtMount === true &&
    activeThread.thread != null &&
    activeThread.messages.length > 0;

  // EBATT-972: bridge the active-thread paging hook into the chat's message
  // array. The older union is rebuilt from raw rows, so dedupe by id and keep
  // any live (not-yet-persisted) messages after it.
  const loadOlderPage = activeThread.loadOlder;
  const loadOlderTurns = useCallback(async (): Promise<boolean> => {
    const merged = await loadOlderPage();
    if (!merged) return false;
    const mergedIds = new Set(merged.map((m) => m.id));
    setMessages((prev) => {
      const liveOnly = prev.filter((m) => !mergedIds.has(m.id));
      return liveOnly.length === 0 ? merged : [...merged, ...liveOnly];
    });
    return true;
  }, [loadOlderPage, setMessages]);

  const resume = useMemo<ResumeState>(
    () => ({
      thread: hasResumable && !resumeDismissed ? activeThread.thread : null,
      checkpoint: activeThread.checkpoint,
      lastMessageAt: activeThread.thread?.last_message_at ?? null,
      shownTurns: activeThread.messages.length,
      conversationTurns: activeThread.conversationTurns ?? 0,
      hasOlder: activeThread.hasOlder === true,
      isLoadingOlder: activeThread.isLoadingOlder,
      olderError: activeThread.olderError,
      loadOlder: loadOlderTurns,
      onContinue: onContinueResume,
      startFresh,
    }),
    [
      hasResumable,
      resumeDismissed,
      activeThread.thread,
      activeThread.checkpoint,
      activeThread.messages.length,
      activeThread.conversationTurns,
      activeThread.hasOlder,
      activeThread.isLoadingOlder,
      activeThread.olderError,
      loadOlderTurns,
      onContinueResume,
      startFresh,
    ],
  );

  // --- 4c. EBATT-222 Sprint 2: synthetic intent opener (FR-wiz-1/2/3) ---

  const { intent, opener, hasFired, fire } = useIntentOpener();

  // Visibility of the client-only <IntentLandingMessage>. State (not a ref) so
  // the variants re-render when the opener arms / drops.
  const [openerVisible, setOpenerVisible] = useState(false);

  // Arm the opener exactly once on a fresh intent landing. Gates are the FR-wiz-3
  // mirror image of the 221 rehydrate effect (L208) — that one requires a
  // truthy thread, this one requires `thread === null` — so they are mutually
  // exclusive and never both claim the empty chat. We do NOT call setMessages
  // here (the opener is presentational, rendered by <IntentLandingMessage>), so
  // there is no race with rehydrate on the messages array at all.
  useEffect(() => {
    if (hasFired()) return;
    if (authState !== "authed") return; // anon keeps the EBATT-216 affordance
    if (intent === "resume") return; // ResumeBanner owns this surface
    if (activeThread.isLoading) return; // wait for the active-thread fetch
    if (activeThread.thread !== null) return; // a prior thread wins (FR-wiz-3)
    if (messages.length !== 0) return; // never overwrite an in-progress chat
    fire();
    intentAddendumRef.current = opener.system_addendum || null;
    autoInvokeToolRef.current = opener.auto_invoke_tool;
    setOpenerVisible(true);
  }, [authState, intent, opener, activeThread.isLoading, activeThread.thread, messages.length, hasFired, fire]);

  // Drop the addendum + hide the opener once a real user turn exists, so
  // subsequent requests omit the intent fields (continuity — FR-wiz-3).
  useEffect(() => {
    if (!messages.some((m) => m.role === "user")) return;
    intentAddendumRef.current = null;
    autoInvokeToolRef.current = null;
    setOpenerVisible((v) => (v ? false : v));
  }, [messages]);

  const intentOpener = openerVisible ? opener : null;

  // --- 5. Stream performance instrumentation (refs only, no state) ---
  const streamStartRef = useRef<number>(0);
  const lastRenderRef = useRef<number>(0);
  const renderCountRef = useRef<number>(0);
  const maxRenderGapRef = useRef<number>(0);

  useEffect(() => {
    if (status === "submitted") {
      streamStartRef.current = performance.now();
      renderCountRef.current = 0;
      maxRenderGapRef.current = 0;
      lastRenderRef.current = 0;
    } else if (status === "streaming") {
      const now = performance.now();
      renderCountRef.current++;
      if (lastRenderRef.current > 0) {
        const gap = now - lastRenderRef.current;
        if (gap > maxRenderGapRef.current) maxRenderGapRef.current = gap;
      }
      if (renderCountRef.current === 1) {
        // First render = client-side TTFT
        lastRenderRef.current = now;
      } else {
        lastRenderRef.current = now;
      }
    } else if (
      status === "ready" &&
      streamStartRef.current > 0 &&
      renderCountRef.current > 0
    ) {
      const totalMs = performance.now() - streamStartRef.current;
      console.log(
        "[stream-metrics:client]",
        JSON.stringify({
          totalMs: Math.round(totalMs),
          renders: renderCountRef.current,
          avgRenderIntervalMs: Math.round(totalMs / renderCountRef.current),
          maxRenderGapMs: Math.round(maxRenderGapRef.current),
        }),
      );
      streamStartRef.current = 0;
    }
  }, [status]);

  // --- 6. ChatActionProvider value (EBATT-216) ---

  // Store the latest onOpenSignupGate callback in a ref so that identity
  // changes on the caller side don't invalidate requestSignupGate's dep array.
  const onOpenSignupGateRef = useRef(onOpenSignupGate);
  useEffect(() => {
    onOpenSignupGateRef.current = onOpenSignupGate;
  });

  // EBATT-216 Sprint 7 — Belt-and-suspenders synchronous draft write before
  // the user leaves for /auth/signup, closing the 1-render-cycle staleness
  // window in the auto-persist effect above.
  const requestSignupGate = useCallback((): void => {
    setDraft(messages);
    onOpenSignupGateRef.current?.();
  }, [messages]);

  // EBATT-972: a card on an earlier assistant turn is "answered" when a later
  // user message exists in the loaded conversation. Recomputed from `messages`
  // on every render, never stored.
  const lastUserTurnIndex = useMemo(
    () => messages.reduce((last, m, i) => (m.role === "user" ? i : last), -1),
    [messages],
  );
  const messageIndexById = useMemo(() => {
    const index = new Map<string, number>();
    messages.forEach((m, i) => index.set(m.id, i));
    return index;
  }, [messages]);
  const hasLaterUserTurn = useCallback(
    (messageId: string): boolean => {
      const at = messageIndexById.get(messageId);
      return at !== undefined && at < lastUserTurnIndex;
    },
    [messageIndexById, lastUserTurnIndex],
  );

  const chatActionValue = useMemo<ChatActionContextType>(
    () => ({
      sendMessage: async (text: string) => {
        await sendMessage({ text });
      },
      requestSignupGate,
      isAuthenticated: authState === "authed",
      hasLaterUserTurn,
    }),
    [sendMessage, requestSignupGate, authState, hasLaterUserTurn],
  );

  // --- 7. Error clear handler ---
  const handleClearAndRetry = useCallback((): void => {
    setMessages([]);
    clearDraft();
  }, [setMessages]);

  // --- 8. EBATT-789 (A3): regenerate() keeps a trailing user message and resends it; the route stores it once.
  const unansweredTurn = isUnansweredRehydratedTail(messages, status, activeThread.messages.map((m) => m.id));
  const retryUnanswered = useCallback((): void => { void regenerate(); }, [regenerate]);

  return {
    messages,
    sendMessage,
    status,
    error,
    stop: stopWithoutThumb,
    setMessages,
    authState,
    project,
    threadId: activeThread.thread?.id ?? null,
    resume,
    intentOpener,
    chatActionValue,
    handleClearAndRetry,
    unansweredTurn,
    retryUnanswered,
  };
}
