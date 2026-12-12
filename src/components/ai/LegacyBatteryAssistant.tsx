"use client";

/**
 * Main chat component for the Battery Assistant.
 * Uses useChat from @ai-sdk/react with DefaultChatTransport.
 *
 * EBATT-216 Sprint 5: admin-only gate removed. Chat is reachable by anonymous
 * visitors (backend anon-aware per Sprint 2). Session-gated actions (save
 * deliverable) surface the SignupGateModal instead of blocking the whole UI.
 * Pre-signup conversation is auto-persisted to sessionStorage via useChatDraft
 * and rehydrated after successful sign-up in the same tab.
 *
 * EBATT-COSMIC-005 Sprint 0.5: chat state management extracted to
 * useBatteryAssistantState hook. UI-only state (isSignupGateOpen, input,
 * dismissedErrorMessage) and UI-only refs/effects remain here.
 *
 * EBATT-COSMIC-005 Sprint 1a: verbatim move from BatteryAssistant.tsx.
 * Only the default export's function name changes.
 */
import { useState, useRef, useEffect, useCallback } from "react";
import { isToolUIPart, getToolName } from "ai";
import ChatMessage from "./ChatMessage";
import ToolLifecycleIndicator from "./ToolLifecycleIndicator";
import ProjectChip from "./ProjectChip";
import ResumeBanner from "./ResumeBanner";
import IntentLandingMessage from "./IntentLandingMessage";
import ExportChatButton from "./ExportChatButton";
import UnansweredTurnNotice from "./UnansweredTurnNotice";
import { useFileUpload } from "@/hooks/useFileUpload";
import { ChatActionProvider } from "./ChatActionContext";
import { MessageFeedbackProvider } from "./MessageFeedbackContext";
import { useMessageFeedback } from "@/hooks/useMessageFeedback";
import SignupGateModal from "@/components/auth/SignupGateModal";
import { useBatteryAssistantState } from "@/hooks/useBatteryAssistantState";

const RESUME_PROJECT_PROMPT = "Resume my project workflow";

const SUGGESTED_PROMPTS = [
  "Find a VRLA battery for a 48V system",
  "Compare EverExceed VRLA models around 200Ah",
  "What LiFePO4 batteries do you have?",
  "Size a battery for 200Ah at 1hr discharge",
  RESUME_PROJECT_PROMPT,
];

export default function LegacyBatteryAssistant(): React.ReactElement {
  // UI-only state — hook owns everything chat-related.
  const [isSignupGateOpen, setIsSignupGateOpen] = useState(false);
  const [input, setInput] = useState("");
  // Track the error message string already dismissed by the user so the
  // banner stays hidden until a fresh error (different message) arrives.
  // @ai-sdk/react v5 has no clearError API; identity-on-message lets a
  // future error reappear the banner without explicit reset.
  const [dismissedErrorMessage, setDismissedErrorMessage] = useState<
    string | null
  >(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Stable callback: flips the UI open boolean. Passed to the hook so it can
  // call it after the synchronous setDraft() in requestSignupGate.
  const openSignupGate = useCallback(() => setIsSignupGateOpen(true), []);

  const {
    messages,
    sendMessage,
    status,
    error,
    stop,
    project,
    threadId,
    resume,
    intentOpener,
    chatActionValue,
    unansweredTurn, retryUnanswered,
    handleClearAndRetry: coreHandleClearAndRetry,
  } = useBatteryAssistantState(openSignupGate);

  // EBATT-481 §4.7 — published to ThumbFeedback via context, not prop-drilled.
  // Legacy has no useToast() call of its own to sit beside; the hook calls it
  // internally, so adding one here would be dead code.
  const feedback = useMessageFeedback(threadId);

  // EBATT-222 Sprint 2 — focus the composer when the user accepts the opener's
  // "start typing to continue" affordance.
  const focusComposer = useCallback(() => textareaRef.current?.focus(), []);

  // Auto-scroll to the bottom on appends and the initial rehydrate, but NOT on
  // a prepend (an older page was loaded): there the reading position stays at
  // the top of the newly loaded page. EBATT-972.
  const firstMessageIdRef = useRef<string | null>(null);
  useEffect(() => {
    const firstId = messages[0]?.id ?? null;
    const previousFirstId = firstMessageIdRef.current;
    firstMessageIdRef.current = firstId;
    if (previousFirstId !== null && firstId !== null && firstId !== previousFirstId) return;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // EBATT-221 Sprint 4 / EBATT-972 — page the earlier turns in, then keep the
  // reading position at the top of the newly loaded page.
  const loadOlderTurns = resume.loadOlder;
  const handleViewPriorTurns = useCallback(async (): Promise<void> => {
    const container = messagesEndRef.current?.closest(".overflow-y-auto");
    const loaded = await loadOlderTurns();
    if (!loaded) return;
    requestAnimationFrame(() => container?.scrollTo({ top: 0, behavior: "smooth" }));
  }, [loadOlderTurns]);

  const isActive = status === "submitted" || status === "streaming";

  /** Auto-resize textarea to fit content, capped at maxHeight. */
  const autoResizeTextarea = useCallback((): void => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const MAX_HEIGHT = 200;
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, []);

  /** Derive the current lifecycle phase for the ToolLifecycleIndicator. */
  const getLifecyclePhase = useCallback(() => {
    if (status === "submitted") return "submitted" as const;
    if (status !== "streaming") return "idle" as const;

    // Check the last assistant message for in-progress tool calls
    const lastMsg = messages[messages.length - 1];
    if (lastMsg?.role === "assistant") {
      for (const part of lastMsg.parts) {
        if (isToolUIPart(part)) {
          const p = part as Record<string, unknown>;
          const state = String(p.state ?? "");
          if (state === "input-streaming" || state === "input-available") {
            return { phase: "tool-running" as const, toolName: getToolName(part) };
          }
        }
      }
    }
    return "streaming" as const;
  }, [status, messages]);

  // Wrap the hook's core clear handler to also dismiss the error banner.
  const handleClearAndRetry = useCallback((): void => {
    coreHandleClearAndRetry();
    setDismissedErrorMessage(error?.message ?? null);
  }, [coreHandleClearAndRetry, error]);

  const handleSubmit = useCallback(async (): Promise<void> => {
    const text = input.trim();
    if (!text || isActive) return;
    setInput("");
    // Reset textarea height after send
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    await sendMessage({ text });
  }, [input, isActive, sendMessage]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit],
  );

  const handleSuggestedPrompt = useCallback(
    async (prompt: string): Promise<void> => {
      if (isActive) return;
      setInput("");
      let text = prompt;
      if (prompt === RESUME_PROJECT_PROMPT && project) {
        text = `Resume my project: ${project.name} (stage ${project.stage}). Show me where I left off.`;
      }
      await sendMessage({ text });
    },
    [isActive, sendMessage, project],
  );

  const handleUploadSuccess = useCallback(
    (
      result: {
        uploadId: string;
        status: string;
        loadStatus?: "ok" | "needsVoltage" | "empty";
        loadSummary?: string;
        failureNotice?: string;
      },
      filename: string,
    ) => {
      let prompt: string;
      // EBATT-264 Sprint 3 — a CSV load list is parsed deterministically
      // server-side; route the exact summary through applyExtractedLoads so the
      // existing Apply/Reject card surfaces and persists loadProfile.steps.
      if (result.loadStatus === "ok" && result.loadSummary) {
        prompt = `I uploaded a CSV load list ("${filename}"). Apply this extracted load schedule exactly, using the applyExtractedLoads tool — do not change any values: ${result.loadSummary}`;
      } else if (result.loadStatus === "needsVoltage") {
        prompt = `I uploaded a CSV load list ("${filename}") with amp-rated loads, but the project has no DC system voltage set. Ask me for the system voltage so the loads can be converted, then apply them${result.loadSummary ? `: ${result.loadSummary}` : "."}`;
      } else if (result.loadStatus === "empty") {
        prompt = `I uploaded a CSV ("${filename}") but no load rows were recognized. The load list needs columns: name, type, rating (e.g. "4kW" or "200A"), and duration in minutes.`;
      } else if (result.status === "review") {
        prompt = `I've uploaded a project document: "${filename}". Please analyze the extraction results. Upload ID: ${result.uploadId}`;
      } else if (result.status === "error") {
        // EBATT-544 (#1125) / EBATT-777: no server text here; failureNotice is eBatt's sentence for the stored code.
        prompt = `I've uploaded a project document: "${filename}", but extraction failed. Upload ID: ${result.uploadId}. ${result.failureNotice ? `eBatt reported: ${result.failureNotice} ` : ""}Can you help me with alternatives?`;
      } else {
        prompt = `I've uploaded a project document: "${filename}". Please retrieve and analyze it. Upload ID: ${result.uploadId}`;
      }
      sendMessage({ text: prompt });
    },
    [sendMessage],
  );

  const {
    fileInputRef,
    uploading,
    uploadError,
    acceptString,
    openFilePicker,
    handleFileChange,
    clearError,
  } = useFileUpload(handleUploadSuccess);

  // EBATT-216 Sprint 5 — admin-only gate removed. Chat renders for all
  // auth states including 'loading' (backend rate-limits anon via
  // rolling-window 30/5min per chat_ip + chat_fp from Sprint 2).

  const lifecyclePhase = getLifecyclePhase();

  return (
    <div className="flex h-full flex-col">
      {/* Top bar — project chip (EBATT-208 Sprint 2) */}
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/60 px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-400 whitespace-nowrap select-none">
            Active project:
          </span>
          <ProjectChip />
        </div>
        {threadId && messages.length > 0 && (
          <ExportChatButton threadId={threadId} />
        )}
      </div>
      {/* Resume banner (EBATT-221 Sprint 4) — renders only when a prior thread
          exists for an authed user; null otherwise (anon / no thread / dismissed). */}
      <ResumeBanner
        thread={resume.thread}
        checkpoint={resume.checkpoint}
        lastMessageAt={resume.lastMessageAt}
        shownTurns={resume.shownTurns}
        conversationTurns={resume.conversationTurns}
        hasOlder={resume.hasOlder}
        isLoadingOlder={resume.isLoadingOlder}
        olderError={resume.olderError}
        onContinue={resume.onContinue}
        onViewPriorTurns={handleViewPriorTurns}
        onStartFresh={resume.startFresh}
      />
      {/* Messages area */}
      <div className="flex-1 overflow-y-auto p-4">
        <MessageFeedbackProvider value={feedback}>
        <ChatActionProvider value={chatActionValue}>
        {messages.length === 0 && intentOpener ? (
          /* EBATT-222 Sprint 2 — synthetic intent opener takes the empty-chat
             slot on a fresh deep-link landing (FR-wiz-1/2). */
          <IntentLandingMessage opener={intentOpener} onFollowup={focusComposer} ui="legacy" />
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center">
            <div className="mb-6 text-center">
              <div className="mb-2 text-xl font-medium text-white">Battery Engineering Assistant</div>
              <p className="text-sm text-slate-400">
                Ask about battery specifications, compare models, or run sizing calculations.
              </p>
              <p data-testid="ai-disclosure" className="mt-2 text-xs text-slate-400">
                AI assistant. Answers are generated by an AI model and can be wrong; check them before you rely on them.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => handleSuggestedPrompt(prompt)}
                  className="rounded-full border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-slate-300 transition-colors hover:border-cyan-500/50 hover:bg-slate-700 hover:text-white"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg, idx) => (
              <ChatMessage
                key={msg.id}
                message={msg}
                isStreaming={
                  isActive &&
                  msg.role === "assistant" &&
                  idx === messages.length - 1
                }
              />
            ))}
          </>
        )}

        <UnansweredTurnNotice show={unansweredTurn} onRetry={retryUnanswered} />
        {/* Tool lifecycle indicator */}
        <ToolLifecycleIndicator phase={lifecyclePhase} />

        {/* Error display */}
        {error && error.message !== dismissedErrorMessage && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
            <div className="text-sm text-red-300">{error.message || "An error occurred. Please try again."}</div>
            <button onClick={handleClearAndRetry} className="mt-2 text-xs text-red-400 underline hover:text-red-300">Clear and try again</button>
          </div>
        )}
        </ChatActionProvider>
        </MessageFeedbackProvider>

        <div ref={messagesEndRef} />
      </div>

      {/* Input area */}
      <div className="border-t border-slate-700 bg-slate-900 p-4">
        {uploadError && (
          <div className="mb-2 flex items-center justify-between rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            <span>{uploadError}</span>
            <button onClick={clearError} className="ml-2 text-red-400 hover:text-red-200">&times;</button>
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept={acceptString}
          onChange={handleFileChange}
          className="hidden"
        />
        <div className="flex items-end gap-2">
          <button
            onClick={openFilePicker}
            disabled={uploading || isActive}
            title="Upload project document"
            className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-3 text-slate-400 transition-colors hover:border-cyan-500/50 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-50 min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            {uploading
              ? <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-cyan-400" />
              : <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5"><path fillRule="evenodd" d="M15.621 4.379a3 3 0 0 0-4.242 0l-7 7a3 3 0 0 0 4.241 4.243h.001l.497-.5a.75.75 0 0 1 1.064 1.057l-.498.501a4.5 4.5 0 0 1-6.364-6.364l7-7a4.5 4.5 0 0 1 6.368 6.36l-3.455 3.553A2.625 2.625 0 1 1 9.52 9.52l3.45-3.451a.75.75 0 1 1 1.061 1.06l-3.45 3.451a1.125 1.125 0 0 0 1.587 1.595l3.454-3.553a3 3 0 0 0 0-4.242Z" clipRule="evenodd" /></svg>
            }
          </button>
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              autoResizeTextarea();
            }}
            onKeyDown={handleKeyDown}
            placeholder="Ask about batteries..."
            rows={1}
            className="flex-1 resize-none rounded-lg border border-slate-600 bg-slate-800 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
            style={{ minHeight: "44px", maxHeight: "200px", overflowY: "hidden" }}
          />
          {isActive ? (
            <button
              onClick={stop}
              className="rounded-lg border border-slate-600 bg-slate-800 px-4 py-3 text-sm text-slate-300 transition-colors hover:bg-slate-700 min-h-[44px] min-w-[44px]"
            >
              Stop
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={!input.trim()}
              className="rounded-lg bg-blue-600 px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 min-h-[44px] min-w-[44px]"
            >
              Send
            </button>
          )}
        </div>
      </div>

      {/* EBATT-216 Sprint 5 — signup gate for session-gated actions. */}
      <SignupGateModal
        isOpen={isSignupGateOpen}
        onClose={() => setIsSignupGateOpen(false)}
        returnPath="/ai-assistant"
      />
    </div>
  );
}
