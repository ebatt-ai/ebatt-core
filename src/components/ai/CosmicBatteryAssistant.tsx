"use client";

/**
 * Cosmic variant of the Battery Assistant chat shell.
 * EBATT-COSMIC-005 Sprint 1b.
 *
 * Functional contracts (FR-chat-2):
 *   - Calls useBatteryAssistantState(openSignupGate) with the same destructure
 *     as LegacyBatteryAssistant — single source of truth for chat state.
 *   - ChatActionProvider wraps the message list with the same chatActionValue.
 *   - SignupGateModal rendered as-is (Sprint 3 migrates to <Modal> primitive).
 *
 * Cosmic chrome changes:
 *   - Sub-bar uses rim-hair border + bg-near/40 surface.
 *   - Empty state uses <Kicker> heading + ghost-button suggested prompts.
 *   - Composer is a <Plate level={1}> glass-shell with raw textarea (aria-label)
 *     and a primary send button (aria-label for a11y).
 *   - Errors fire useToast().fault() with "Clear and try again" action (Fallback A1).
 *   - Upload errors fire useToast().fault() without action.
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
import { useToast } from "@/components/ui/ToastProvider";
import { Plate } from "@/components/ui/Plate";
import { Kicker } from "@/components/ui/Kicker";
import { Button } from "@/components/ui/Button";

const RESUME_PROJECT_PROMPT = "Resume my project workflow";

const SUGGESTED_PROMPTS = [
  "Find a VRLA battery for a 48V system",
  "Compare EverExceed VRLA models around 200Ah",
  "What LiFePO4 batteries do you have?",
  "Size a battery for 200Ah at 1hr discharge",
  RESUME_PROJECT_PROMPT,
];

function UploadIcon(): React.ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
      <path fillRule="evenodd" d="M15.621 4.379a3 3 0 0 0-4.242 0l-7 7a3 3 0 0 0 4.241 4.243h.001l.497-.5a.75.75 0 0 1 1.064 1.057l-.498.501a4.5 4.5 0 0 1-6.364-6.364l7-7a4.5 4.5 0 0 1 6.368 6.36l-3.455 3.553A2.625 2.625 0 1 1 9.52 9.52l3.45-3.451a.75.75 0 1 1 1.061 1.06l-3.45 3.451a1.125 1.125 0 0 0 1.587 1.595l3.454-3.553a3 3 0 0 0 0-4.242Z" clipRule="evenodd" />
    </svg>
  );
}

function SendIcon(): React.ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
      <path d="M3.105 2.288a.75.75 0 0 0-.826.95l1.414 4.926A1.5 1.5 0 0 0 5.135 9.25h6.115a.75.75 0 0 1 0 1.5H5.135a1.5 1.5 0 0 0-1.442 1.086l-1.414 4.926a.75.75 0 0 0 .826.95 28.896 28.896 0 0 0 15.293-7.154.75.75 0 0 0 0-1.115A28.897 28.897 0 0 0 3.105 2.288Z" />
    </svg>
  );
}

export default function CosmicBatteryAssistant(): React.ReactElement {
  const [isSignupGateOpen, setIsSignupGateOpen] = useState(false);
  const [input, setInput] = useState("");
  const [dismissedErrorMessage, setDismissedErrorMessage] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Guards error-to-toast bridge against re-firing the same error message.
  const firedErrorRef = useRef<string | null>(null);
  const firedUploadErrorRef = useRef<string | null>(null);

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

  // EBATT-222 Sprint 2 — focus the composer when the user accepts the opener's
  // "start typing to continue" affordance.
  const focusComposer = useCallback(() => textareaRef.current?.focus(), []);

  const toast = useToast();

  // EBATT-481 §4.7 — published to ThumbFeedback via context, not prop-drilled.
  const feedback = useMessageFeedback(threadId);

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

  const autoResizeTextarea = useCallback((): void => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const MAX_HEIGHT = 200;
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, []);

  const getLifecyclePhase = useCallback(() => {
    if (status === "submitted") return "submitted" as const;
    if (status !== "streaming") return "idle" as const;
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

  const handleClearAndRetry = useCallback((): void => {
    coreHandleClearAndRetry();
    setDismissedErrorMessage(error?.message ?? null);
  }, [coreHandleClearAndRetry, error]);

  // Error-to-toast bridge (FR-chat-2, Fallback A1). The ref prevents the
  // same error message from triggering multiple toasts.
  useEffect(() => {
    if (!error || error.message === firedErrorRef.current) return;
    firedErrorRef.current = error.message;
    toast.fault(error.message ?? "An error occurred.", undefined, {
      label: "Clear and try again",
      onClick: handleClearAndRetry,
    });
  }, [error, handleClearAndRetry, toast]);

  const handleSubmit = useCallback(async (): Promise<void> => {
    const text = input.trim();
    if (!text || isActive) return;
    setInput("");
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
  } = useFileUpload(handleUploadSuccess);

  // Upload error toast bridge.
  useEffect(() => {
    if (!uploadError || uploadError === firedUploadErrorRef.current) return;
    firedUploadErrorRef.current = uploadError;
    toast.fault(uploadError);
  }, [uploadError, toast]);

  const lifecyclePhase = getLifecyclePhase();

  // Suppress unused variable warning — dismissedErrorMessage is kept for
  // parity with LegacyBatteryAssistant's UI-state shape.
  void dismissedErrorMessage;

  return (
    <div className="flex h-full flex-col">
      {/* Top sub-bar — project chip (EBATT-208, FR-chat-3) */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b border-rim-hair px-4 py-2"
        style={{ backgroundColor: "color-mix(in srgb, var(--bg-near) 40%, transparent)" }}
      >
        {/* EBATT-558 (#1237): both rows wrap — "Active project:" + the 280 px chip + Export exceed 390 px. */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink-2 whitespace-nowrap select-none">
            Active project:
          </span>
          <ProjectChip />
        </div>
        {threadId && messages.length > 0 && (
          <ExportChatButton threadId={threadId} />
        )}
      </div>

      {/* Resume banner (EBATT-221 Sprint 4) — shared resume state; renders only
          when a prior thread exists for an authed user. */}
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
            /* EBATT-222 Sprint 2 — synthetic intent opener (FR-wiz-1/2) */
            <IntentLandingMessage opener={intentOpener} onFollowup={focusComposer} ui="cosmic" />
          ) : messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center">
              <div className="mb-6 text-center">
                <div className="mb-2">
                  <Kicker color="rim">Battery Engineering Assistant</Kicker>
                </div>
                <p className="text-sm text-ink-2">
                  Ask about battery specifications, compare models, or run sizing calculations.
                </p>
                <p data-testid="ai-disclosure" className="mt-2 text-xs text-ink-2">
                  AI assistant. Answers are generated by an AI model and can be wrong; check them before you rely on them.
                </p>
              </div>
              {/* FR-chat-4: ghost-button suggested prompts with rim hover border */}
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <Button
                    key={prompt}
                    variant="ghost"
                    size="sm"
                    onClick={() => handleSuggestedPrompt(prompt)}
                    className="hover:border hover:border-rim"
                  >
                    {prompt}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg, idx) => (
                <ChatMessage
                  key={msg.id}
                  message={msg}
                  ui="cosmic"
                  isStreaming={
                    isActive &&
                    msg.role === "assistant" &&
                    idx === messages.length - 1
                  }
                />
              ))}
            </>
          )}

          <UnansweredTurnNotice show={unansweredTurn} onRetry={retryUnanswered} ui="cosmic" />
          {/* Tool lifecycle indicator */}
          <ToolLifecycleIndicator phase={lifecyclePhase} />
        </ChatActionProvider>
        </MessageFeedbackProvider>

        <div ref={messagesEndRef} />
      </div>

      {/* Composer — glass-shell (FR-chat-5) */}
      <div className="border-t border-rim-hair p-4">
        <input
          ref={fileInputRef}
          type="file"
          accept={acceptString}
          onChange={handleFileChange}
          className="hidden"
        />
        <Plate level={1} className="flex items-end gap-2 p-2">
          <button
            onClick={openFilePicker}
            disabled={uploading || isActive}
            title="Upload project document"
            aria-label="Upload project document"
            className="flex-shrink-0 rounded border border-rim-hair bg-transparent px-2 py-2 text-ink-2 transition-colors hover:border-rim hover:text-rim disabled:cursor-not-allowed disabled:opacity-50 min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            {uploading
              ? <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-ink-3 border-t-rim" />
              : <UploadIcon />
            }
          </button>
          {/* Raw textarea used here for aria-label + onKeyDown support not
              available on the <Textarea> primitive (FR-chat-5 auto-sizing). */}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              autoResizeTextarea();
            }}
            onKeyDown={handleKeyDown}
            placeholder="Ask about batteries..."
            aria-label="Message Battery Assistant"
            rows={1}
            className="flex-1 resize-none bg-transparent border-0 px-2 py-2 text-sm text-ink placeholder:text-ink-4 focus:outline-none min-h-[44px]"
            style={{ maxHeight: "200px", overflowY: "hidden" }}
          />
          {isActive ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={stop}
              className="flex-shrink-0"
            >
              Stop
            </Button>
          ) : (
            /* Raw button preserves aria-label; Button primitive doesn't expose it. */
            <button
              onClick={handleSubmit}
              disabled={!input.trim()}
              aria-label="Send message"
              className="flex-shrink-0 inline-flex items-center justify-center rounded-sm bg-rim text-ink-bright hover:bg-rim-deep transition-colors min-h-[44px] min-w-[44px] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <SendIcon />
            </button>
          )}
        </Plate>
      </div>

      {/* EBATT-216 Sprint 5 — signup gate (Sprint 3 migrates to <Modal> primitive) */}
      <SignupGateModal
        isOpen={isSignupGateOpen}
        onClose={() => setIsSignupGateOpen(false)}
        returnPath="/ai-assistant"
      />
    </div>
  );
}
